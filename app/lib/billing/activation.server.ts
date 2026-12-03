import { and, eq, inArray, max } from "drizzle-orm";

import { payment, subscription } from "../db/billing-schema";
import { promoRedemption } from "../db/growth-schema";
import { db } from "../db/db.server";
import { transitionLog } from "../state-machine";
import {
  decideActivation,
  type ActivationDecision,
  type ActivationPaymentFacts,
  type ActivationStaleReason,
  type ActivationSubscriptionFacts,
} from "./activation-decision.server";
import {
  sendChargeSucceededEmail,
  sendSubscriptionStartedEmail,
} from "./billing-emails.server";
import { billingLog } from "./billing-log.server";
import { billingConfig } from "./config.server";
import type { ProviderPayment } from "./gateway.server";
import { getPlan, parseAmountMinor, planForAmount } from "./plans.server";
import { releasePromoForPayment } from "./promo.server";
import {
  payPendingReferralRewards,
  qualifyReferral,
} from "../growth/referral.server";
import { refundStrayPayment } from "./refunds.server";
import {
  getPaymentById,
  getSubscriptionById,
  paymentAttemptState,
  subscriptionPhase,
  transitionSubscription,
  type PaymentAttemptPhase,
  type PaymentRow,
  type SubscriptionEvent,
  type SubscriptionPhaseName,
  type SubscriptionRow,
  type SubscriptionTransition,
  type SubscriptionUpdate,
} from "./subscription.server";

/**
 * Apply a re-fetched provider payment to our state.
 *
 * The provider object, never a webhook body, is authoritative. The function
 * is idempotent: duplicate return-page loads, webhook retries and a sweep all
 * call it, and at most one of them activates the subscription. A succeeded
 * payment alone is not enough: the provider must report the method as saved
 * with an identifier, otherwise the money moved but there is nothing to charge
 * next month.
 *
 * This module is the persistence adapter. `decideActivation` owns the policy;
 * the writes below keep the same transaction, conditional-update guards and
 * billing log lines they had before the decision was made explicit.
 */

export type ActivationOutcome =
  | {
      status: "active";
      paymentId: string;
      subscriptionId: string;
      nextChargeAt: Date | null;
    }
  | { status: "pending"; paymentId: string }
  | { status: "card_not_saved"; paymentId: string }
  | { status: "test_payment"; paymentId: string }
  | {
      /** A renewal settled for a period the subscription had already passed. */
      status: "stale";
      paymentId: string;
    }
  | { status: "failed"; paymentId: string; reason: string }
  | { status: "not_found"; paymentId: string };

type ActivationOutcomeBody =
  | { status: "active"; subscriptionId: string; nextChargeAt: Date | null }
  | {
      status: "stale";
      subscriptionId: string;
      reason: ActivationStaleReason;
    }
  | { status: "failed"; reason: string };

type ActivationSubscriptionTransition = {
  from: SubscriptionPhaseName;
  event: SubscriptionEvent["type"];
  outcome: SubscriptionTransition;
};

type ActivationTransactionResult = {
  outcome: ActivationOutcomeBody;
  decision: ActivationDecision;
  /** Set when an Initial payment went through the Subscription transition. */
  subscriptionTransition?: ActivationSubscriptionTransition;
};

function paymentFacts(
  row: PaymentRow,
  status: PaymentRow["status"] = row.status,
): ActivationPaymentFacts {
  return {
    kind: row.kind,
    status,
    providerPaymentId: row.providerPaymentId,
    periodIndex: row.periodIndex,
    amountMinor: row.amountMinor,
    currency: row.currency,
    failureReason: row.failureReason,
    receiptState: row.receiptState,
  };
}

function subscriptionFacts(row: SubscriptionRow): ActivationSubscriptionFacts {
  return {
    id: row.id,
    status: row.status,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
    periodIndex: row.periodIndex,
    intervalMonths: row.intervalMonths,
    paymentMethodId: row.paymentMethodId,
  };
}

function decisionOutcome(decision: ActivationDecision): "applied" | "rejected" {
  if (
    decision.status === "activate" ||
    decision.status === "active" ||
    decision.status === "pending"
  ) {
    return "applied";
  }

  return "rejected";
}

function decisionPhase(decision: ActivationDecision): string {
  switch (decision.status) {
    case "activate":
    case "active":
      return "active";
    case "pending":
      return decision.confirmationUrl ? "awaiting_provider" : "submitted";
    case "card_not_saved":
    case "test_payment":
      return "succeeded";
    case "stale":
      return "stale";
    case "failed":
      return "failed";
  }
}

function logActivationDecision(
  from: PaymentAttemptPhase,
  decision: ActivationDecision,
): void {
  transitionLog({
    machine: "activation",
    from,
    event: "provider_payment_checked",
    to: decisionPhase(decision),
    outcome: decisionOutcome(decision),
    ...(decision.status === "failed" || decision.status === "stale"
      ? { reason: decision.reason }
      : {}),
  });
}

async function applyPreflightFailure(
  paymentId: string,
  row: PaymentRow,
  decision: Extract<ActivationDecision, { status: "failed" }>,
  providerPayment: ProviderPayment,
  now: Date,
): Promise<ActivationOutcome> {
  switch (decision.reason) {
    case "previously_failed": {
      if (decision.storeProviderOutcome) {
        await db
          .update(payment)
          .set({
            providerPaymentId: providerPayment.id,
            isTest: providerPayment.test,
            confirmationUrl:
              providerPayment.confirmationUrl ?? row.confirmationUrl,
            settledAt: now,
            updatedAt: now,
            ...(providerPayment.status === "canceled"
              ? {
                  cancellationParty:
                    providerPayment.cancellation?.party ?? null,
                  cancellationReason:
                    providerPayment.cancellation?.reason ?? null,
                }
              : {}),
          })
          .where(eq(payment.id, row.id));
      }

      // A superseded checkout page that was paid anyway is real money.
      // Nothing about it can activate the subscription, so return it instead
      // of leaving the payer with a failed row and a support request.
      if (
        providerPayment.status === "succeeded" &&
        row.failureReason === "superseded" &&
        parseAmountMinor(providerPayment.amount.value) === row.amountMinor &&
        providerPayment.amount.currency.toUpperCase() ===
          row.currency.toUpperCase()
      ) {
        try {
          await refundStrayPayment(
            {
              ...row,
              providerPaymentId: providerPayment.id,
              isTest: providerPayment.test,
              settledAt: now,
              updatedAt: now,
            },
            "superseded_checkout",
            now,
          );
        } catch (error) {
          // The refund row is the retry marker; an unexpected failure here
          // must not turn the return page into a 500.
          billingLog("refund.failed", {
            paymentId,
            reason: "superseded_checkout",
            kind: error instanceof Error ? error.name : "unknown",
          });
        }
      }

      billingLog("payment.failed", {
        paymentId,
        reason: row.failureReason ?? "failed",
      });

      return {
        status: "failed",
        paymentId,
        reason: row.failureReason ?? "failed",
      };
    }
    case "provider_mismatch":
      billingLog("payment.mismatch", {
        paymentId,
        reason: "provider_payment_id",
      });

      return { status: "failed", paymentId, reason: "provider_mismatch" };
    case "amount_mismatch":
      await db
        .update(payment)
        .set({ failureReason: "amount_mismatch", updatedAt: now })
        .where(eq(payment.id, row.id));

      billingLog("payment.mismatch", { paymentId, reason: "amount" });

      return { status: "failed", paymentId, reason: "amount_mismatch" };
    case "canceled":
      await db
        .update(payment)
        .set({
          providerPaymentId: providerPayment.id,
          isTest: providerPayment.test,
          status: "canceled",
          cancellationParty: providerPayment.cancellation?.party ?? null,
          cancellationReason: providerPayment.cancellation?.reason ?? null,
          settledAt: now,
          updatedAt: now,
        })
        .where(eq(payment.id, row.id));

      billingLog("payment.canceled", {
        paymentId,
        reason: providerPayment.cancellation?.reason ?? "unknown",
      });

      return { status: "failed", paymentId, reason: "canceled" };
    case "provider_abandoned":
      await db
        .update(payment)
        .set({
          providerPaymentId: providerPayment.id,
          isTest: providerPayment.test,
          status: "failed",
          confirmationUrl:
            providerPayment.confirmationUrl ?? row.confirmationUrl,
          failureReason: "provider_abandoned",
          settledAt: now,
          updatedAt: now,
        })
        .where(eq(payment.id, row.id));

      billingLog("payment.abandoned", { paymentId });

      return { status: "failed", paymentId, reason: "provider_abandoned" };
    case "not_paid":
      await db
        .update(payment)
        .set({
          providerPaymentId: providerPayment.id,
          isTest: providerPayment.test,
          status: "failed",
          failureReason: "not_paid",
          settledAt: now,
          updatedAt: now,
        })
        .where(eq(payment.id, row.id));

      return { status: "failed", paymentId, reason: "not_paid" };
    case "missing_subscription":
      // The settlement transaction reports this, because a subscription could
      // be written between the read and the guarded update.
      return { status: "failed", paymentId, reason: "missing_subscription" };
    case "not_activatable":
      return { status: "failed", paymentId, reason: "not_activatable" };
  }
}

export async function applyProviderPayment(
  paymentId: string,
  providerPayment: ProviderPayment,
): Promise<ActivationOutcome> {
  const row = await getPaymentById(paymentId);

  if (!row) {
    return { status: "not_found", paymentId };
  }

  const now = new Date();
  const config = billingConfig();
  const activationConfig = {
    allowTestPayments: config.allowTestPayments,
    fiscalMode: config.fiscalMode,
  };
  const from = paymentAttemptState(row).phase;
  const currentSubscription = await getSubscriptionById(row.subscriptionId);
  // The plan the payment was created for, from its frozen amount. A recovery
  // checkout does not rewrite the subscription until this payment succeeds.
  // A legacy amount resolves to its current identifier with the amount that
  // was charged, so activation never re-prices an old payer.
  // A discounted promo payment no longer matches a catalogue amount, so the
  // Payment carries the plan it was created for. Legacy rows without the
  // identifier keep resolving from their frozen amount.
  const paidPlan =
    getPlan(row.planId ?? null) ?? planForAmount(row.amountMinor, row.currency);
  const initialDecision = decideActivation({
    payment: paymentFacts(row),
    subscription: currentSubscription
      ? subscriptionFacts(currentSubscription)
      : null,
    provider: providerPayment,
    config: activationConfig,
    plan: paidPlan,
    now,
  });

  if (
    initialDecision.status === "failed" &&
    initialDecision.reason !== "missing_subscription"
  ) {
    const outcome = await applyPreflightFailure(
      paymentId,
      row,
      initialDecision,
      providerPayment,
      now,
    );

    // A code is only consumed by money that bought access. A declined,
    // abandoned or stale attempt gives its reserved use back.
    await releasePromoForPayment(paymentId, now).catch(() => {});

    logActivationDecision(from, initialDecision);

    return outcome;
  }

  const providerColumns = {
    providerPaymentId: providerPayment.id,
    isTest: providerPayment.test,
    updatedAt: now,
  };

  if (initialDecision.status === "pending") {
    await db
      .update(payment)
      .set({
        ...providerColumns,
        status: "pending",
        confirmationUrl: providerPayment.confirmationUrl ?? row.confirmationUrl,
      })
      .where(eq(payment.id, row.id));

    logActivationDecision(from, initialDecision);

    return { status: "pending", paymentId };
  }

  if (initialDecision.status === "test_payment") {
    await db
      .update(payment)
      .set({ ...providerColumns, status: "succeeded", settledAt: now })
      .where(eq(payment.id, row.id));

    billingLog("payment.test", { paymentId });
    logActivationDecision(from, initialDecision);

    return { status: "test_payment", paymentId };
  }

  if (initialDecision.status === "card_not_saved") {
    await db
      .update(payment)
      .set({ ...providerColumns, status: "succeeded", settledAt: now })
      .where(eq(payment.id, row.id));

    billingLog("payment.card-not-saved", { paymentId });
    logActivationDecision(from, initialDecision);

    return { status: "card_not_saved", paymentId };
  }

  // A settled provider-mode charge carried its receipt in the request the
  // provider accepted. Only a receipt we were waiting on becomes sent; a row
  // that never had one, or whose request failed, keeps its honest state.
  const receiptState =
    config.fiscalMode === "provider" && row.receiptState === "pending"
      ? "sent"
      : row.receiptState;

  const result = db.transaction((tx): ActivationTransactionResult => {
    const [settlementSubscription] = tx
      .select()
      .from(subscription)
      .where(eq(subscription.id, row.subscriptionId))
      .all();
    const [currentPayment] = tx
      .select()
      .from(payment)
      .where(eq(payment.id, row.id))
      .all();

    const decision = decideActivation({
      payment: paymentFacts(row, currentPayment?.status ?? row.status),
      subscription: settlementSubscription
        ? subscriptionFacts(settlementSubscription)
        : null,
      provider: providerPayment,
      config: activationConfig,
      plan: paidPlan,
      now,
    });

    if (decision.status === "failed") {
      return {
        outcome: {
          status: "failed",
          reason:
            decision.reason === "previously_failed"
              ? (decision.storedReason ?? "failed")
              : decision.reason,
        },
        decision,
      };
    }

    if (decision.status === "active") {
      // A second initial payment (a superseded provider page that was paid
      // anyway) is real money. Settle the row and report it as a duplicate,
      // rather than logging an activation and emailing the payer again.
      if (currentPayment && currentPayment.status !== "succeeded") {
        tx.update(payment)
          .set({
            ...providerColumns,
            status: "succeeded",
            receiptState,
            settledAt: now,
          })
          .where(and(eq(payment.id, row.id), eq(payment.status, "pending")))
          .run();

        // The duplicate is refunded, so its promo use was never spent.
        tx.update(promoRedemption)
          .set({ status: "released", releasedAt: now, updatedAt: now })
          .where(
            and(
              eq(promoRedemption.paymentId, paymentId),
              eq(promoRedemption.status, "reserved"),
            ),
          )
          .run();

        billingLog("payment.mismatch", {
          paymentId,
          subscriptionId: decision.subscriptionId,
          reason: "duplicate_initial",
        });

        return {
          outcome: {
            status: "stale",
            subscriptionId: decision.subscriptionId,
            reason: "duplicate_initial",
          },
          decision: {
            status: "stale",
            reason: "duplicate_initial",
            settle: true,
          },
        };
      }

      return {
        outcome: {
          status: "active",
          subscriptionId: decision.subscriptionId,
          nextChargeAt: decision.nextChargeAt,
        },
        decision,
      };
    }

    if (!settlementSubscription) {
      return {
        outcome: { status: "failed", reason: "missing_subscription" },
        decision: {
          status: "failed",
          reason: "missing_subscription",
          storedReason: null,
          storeProviderOutcome: false,
        },
      };
    }

    if (decision.status === "stale") {
      if (decision.settle) {
        tx.update(payment)
          .set({
            ...providerColumns,
            status: "succeeded",
            receiptState,
            settledAt: now,
          })
          .where(eq(payment.id, row.id))
          .run();
      }

      return {
        outcome: {
          status: "stale",
          subscriptionId: settlementSubscription.id,
          reason: decision.reason,
        },
        decision,
      };
    }

    if (decision.status !== "activate") {
      return {
        outcome: { status: "failed", reason: "not_activatable" },
        decision: {
          status: "failed",
          reason: "not_activatable",
          storedReason: null,
          storeProviderOutcome: false,
        },
      };
    }

    const savedMethod = decision.methodSaved
      ? providerPayment.paymentMethod
      : null;

    // An Initial payment starts the Subscription through the one explicit
    // transition. A renewal keeps its existing write until the renewal slice
    // moves it to the same seam.
    let subscriptionPatch: SubscriptionUpdate;
    let subscriptionTransition: ActivationSubscriptionTransition | undefined;

    if (row.kind === "initial") {
      const methodId =
        savedMethod?.id ?? settlementSubscription.paymentMethodId;

      if (!methodId) {
        return {
          outcome: { status: "failed", reason: "not_activatable" },
          decision: {
            status: "failed",
            reason: "not_activatable",
            storedReason: null,
            storeProviderOutcome: false,
          },
        };
      }

      const fromPhase = subscriptionPhase(settlementSubscription, {
        now,
        dunningDays: config.dunningDays,
      }).name;
      // A recovery can follow a still-pending renewal from the old era. Move
      // the index past every payment already stored so the next renewal does
      // not collide with (or wait forever on) an attempt we inherited.
      const [highest] = tx
        .select({ value: max(payment.periodIndex) })
        .from(payment)
        .where(eq(payment.subscriptionId, settlementSubscription.id))
        .all();
      const transition = transitionSubscription({
        row: settlementSubscription,
        event: {
          type: "initial_payment_succeeded",
          now,
          isTest: providerPayment.test,
          method: { id: methodId, card: savedMethod?.card ?? null },
          plan: paidPlan,
          periodIndexFloor: highest?.value ?? 0,
        },
        dunningDays: config.dunningDays,
      });

      subscriptionTransition = {
        from: fromPhase,
        event: "initial_payment_succeeded",
        outcome: transition,
      };

      if (!transition.applied) {
        // A charge that settles after the payer stopped is recorded, never
        // revived. The Subscription itself is left alone.
        if (transition.reason === "already_stopped") {
          tx.update(payment)
            .set({
              ...providerColumns,
              status: "succeeded",
              receiptState,
              settledAt: now,
            })
            .where(eq(payment.id, row.id))
            .run();

          return {
            outcome: {
              status: "stale",
              subscriptionId: settlementSubscription.id,
              reason: "subscription_stopped",
            },
            decision,
            subscriptionTransition,
          };
        }

        return {
          outcome: { status: "failed", reason: "not_activatable" },
          decision: {
            status: "failed",
            reason: "not_activatable",
            storedReason: null,
            storeProviderOutcome: false,
          },
          subscriptionTransition,
        };
      }

      subscriptionPatch = transition.next.patch;
    } else {
      // A renewal can race a cancellation made while the charge was in
      // flight. The payer keeps the period they paid for, but the row must
      // still stop at its end rather than silently resume autopayments.
      //
      // The pending plan is applied only when the charged amount is exactly
      // its catalogue price: that is the attempt the renewal pass created for
      // it. A reused attempt from before the schedule, or a legacy frozen
      // amount, leaves both the subscription terms and the pending choice
      // alone, so the change simply waits for the next period.
      const pendingPlan = settlementSubscription.pendingPlanId
        ? getPlan(settlementSubscription.pendingPlanId)
        : null;
      const applyPendingPlan =
        pendingPlan !== null &&
        pendingPlan.amountMinor === row.amountMinor &&
        pendingPlan.currency.toUpperCase() === row.currency.toUpperCase();

      subscriptionPatch = {
        ...(applyPendingPlan
          ? {
              planId: pendingPlan.id,
              amountMinor: pendingPlan.amountMinor,
              currency: pendingPlan.currency,
              interval: pendingPlan.interval,
              intervalMonths: pendingPlan.intervalMonths,
              pendingPlanId: null,
            }
          : {}),
        status: "active",
        currentPeriodStart: decision.periodStart,
        currentPeriodEnd: decision.periodEnd,
        periodIndex: decision.periodIndex,
        cancelAtPeriodEnd: settlementSubscription.cancelAtPeriodEnd,
        paymentMethodId: savedMethod
          ? savedMethod.id
          : settlementSubscription.paymentMethodId,
        cardLast4: savedMethod
          ? (savedMethod.card?.last4 ?? null)
          : settlementSubscription.cardLast4,
        cardBrand: savedMethod
          ? (savedMethod.card?.brand ?? null)
          : settlementSubscription.cardBrand,
        cardExpiryMonth: savedMethod
          ? (savedMethod.card?.expiryMonth ?? null)
          : settlementSubscription.cardExpiryMonth,
        cardExpiryYear: savedMethod
          ? (savedMethod.card?.expiryYear ?? null)
          : settlementSubscription.cardExpiryYear,
        isTest: providerPayment.test,
        canceledAt: null,
        retryCount: 0,
        nextRetryAt: null,
        lastFailureReason: null,
        renewalClaimedAt: null,
        updatedAt: now,
      };
    }

    const updated = tx
      .update(subscription)
      .set(subscriptionPatch)
      .where(
        // An initial payment activates a first purchase and also the
        // recovery checkout a past-due payer starts to add a working card.
        // Nothing else can be revived: the stopped statuses and an already
        // active row never match.
        row.kind === "initial"
          ? and(
              eq(subscription.id, settlementSubscription.id),
              inArray(subscription.status, ["incomplete", "past_due"]),
            )
          : and(
              eq(subscription.id, settlementSubscription.id),
              inArray(subscription.status, ["active", "past_due"]),
            ),
      )
      .run();

    if (updated.changes === 0) {
      // Another request activated this subscription between our read and our
      // write. Its period wins; this payment settles without extending it.
      const [latest] = tx
        .select()
        .from(subscription)
        .where(eq(subscription.id, settlementSubscription.id))
        .all();

      if (latest?.status === "active") {
        return {
          outcome: {
            status: "active",
            subscriptionId: latest.id,
            nextChargeAt: latest.currentPeriodEnd,
          },
          decision: {
            status: "active",
            subscriptionId: latest.id,
            nextChargeAt: latest.currentPeriodEnd,
          },
        };
      }

      // The row stopped between our read and our write. A renewal is settled
      // like any other late charge and never becomes an activation failure
      // that dunning would try to act on.
      if (row.kind === "renewal") {
        tx.update(payment)
          .set({
            ...providerColumns,
            status: "succeeded",
            receiptState,
            settledAt: now,
          })
          .where(eq(payment.id, row.id))
          .run();

        return {
          outcome: {
            status: "stale",
            subscriptionId: settlementSubscription.id,
            reason: "subscription_stopped",
          },
          decision: {
            status: "stale",
            reason: "subscription_stopped",
            settle: true,
          },
        };
      }

      return {
        outcome: { status: "failed", reason: "not_activatable" },
        decision: {
          status: "failed",
          reason: "not_activatable",
          storedReason: null,
          storeProviderOutcome: false,
        },
      };
    }

    tx.update(payment)
      .set({
        ...providerColumns,
        status: "succeeded",
        confirmationUrl: providerPayment.confirmationUrl ?? row.confirmationUrl,
        receiptState,
        settledAt: now,
      })
      .where(eq(payment.id, row.id))
      .run();

    // The promo use becomes permanent in the same transaction that settles
    // the money, so a crash cannot make a paid use age out of the counter.
    if (row.kind === "initial") {
      tx.update(promoRedemption)
        .set({ status: "applied", appliedAt: now, updatedAt: now })
        .where(
          and(
            eq(promoRedemption.paymentId, paymentId),
            eq(promoRedemption.status, "reserved"),
          ),
        )
        .run();
    }

    return {
      outcome: {
        status: "active",
        subscriptionId: decision.subscriptionId,
        nextChargeAt: decision.periodEnd,
      },
      decision,
    };
  });

  const { outcome, decision } = result;

  // The receipt only becomes sent on the paths that actually settle the
  // payment row; a replay that writes nothing must not claim otherwise.
  if (
    receiptState === "sent" &&
    row.receiptState !== "sent" &&
    (decision.status === "activate" ||
      (decision.status === "stale" && decision.settle))
  ) {
    transitionLog({
      machine: "receipt",
      from: "pending",
      event: "charge_receipt_sent",
      to: "sent",
      outcome: "applied",
    });
  }

  if (result.subscriptionTransition) {
    const {
      from: fromPhase,
      event,
      outcome: transition,
    } = result.subscriptionTransition;

    transitionLog({
      machine: "subscription",
      from: fromPhase,
      event,
      to: transition.applied ? transition.next.phase : fromPhase,
      outcome: transition.applied ? "applied" : "rejected",
      ...(transition.applied ? {} : { reason: transition.reason }),
    });
  }

  if (outcome.status === "stale") {
    // A second initial payment settled on an already-active subscription is
    // real money that bought no extra access. Return it rather than booking
    // it as a silent duplicate.
    if (outcome.reason === "duplicate_initial") {
      const settledRow = await getPaymentById(paymentId);

      if (settledRow?.providerPaymentId) {
        try {
          await refundStrayPayment(settledRow, "duplicate_initial", now);
        } catch (error) {
          billingLog("refund.failed", {
            paymentId,
            reason: "duplicate_initial",
            kind: error instanceof Error ? error.name : "unknown",
          });
        }
      }
    }

    billingLog("payment.stale", {
      paymentId,
      subscriptionId: outcome.subscriptionId,
      periodIndex: row.periodIndex,
      reason: outcome.reason,
    });

    logActivationDecision(from, decision);

    return { status: "stale", paymentId };
  }

  if (outcome.status === "failed") {
    billingLog("payment.failed", { paymentId, reason: outcome.reason });
    logActivationDecision(from, decision);

    return { status: "failed", paymentId, reason: outcome.reason };
  }

  billingLog("payment.activated", {
    paymentId,
    subscriptionId: outcome.subscriptionId,
    kind: row.kind,
    isTest: providerPayment.test,
  });

  logActivationDecision(from, decision);

  // Growth hooks run after the money is settled. The referee's first payment
  // is what qualifies a referral; the payer's own pending referral rewards are
  // paid when they start paying. Neither can fail the activation: a missed
  // payout is a support task, not a reason to deny access that was bought.
  if (row.kind === "initial") {
    try {
      await qualifyReferral({
        refereeUserId: row.userId,
        paymentId,
        paymentMethodId: providerPayment.paymentMethod?.id ?? null,
        now,
      });
    } catch (error) {
      billingLog("referral.qualify-failed", {
        paymentId,
        kind: error instanceof Error ? error.name : "unknown",
      });
    }

    try {
      await payPendingReferralRewards(row.userId, now);
    } catch (error) {
      billingLog("referral.reward-failed", {
        userId: row.userId,
        kind: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  // The money is settled and the state is written. Notices run afterwards,
  // keyed by payment, so the return page, a webhook retry and the sweep all
  // converge on one send. Their module never throws; a failure is a log line.
  const settledSubscription = await getSubscriptionById(outcome.subscriptionId);
  const settledPayment = (await getPaymentById(paymentId)) ?? row;

  if (settledSubscription) {
    if (row.kind === "initial") {
      await sendSubscriptionStartedEmail(settledSubscription, settledPayment);
    }

    await sendChargeSucceededEmail(settledSubscription, settledPayment);
  }

  return {
    status: "active",
    paymentId,
    subscriptionId: outcome.subscriptionId,
    nextChargeAt: outcome.nextChargeAt,
  };
}
