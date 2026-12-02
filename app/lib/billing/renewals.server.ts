import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
} from "drizzle-orm";

import { payment, subscription } from "../db/billing-schema";
import { user } from "../db/schema";
import { db } from "../db/db.server";
import { formatRuDate } from "../utils/dates";
import { transitionLog } from "../state-machine";
import { applyProviderPayment } from "./activation.server";
import {
  sendChargeFailedEmail,
  sendSubscriptionSuspendedEmail,
} from "./billing-emails.server";
import { billingLog } from "./billing-log.server";
import { billingConfig } from "./config.server";
import { applyDunningFailure } from "./dunning.server";
import { createRenewalPayment, GatewayError } from "./gateway.server";
import { addMonthsClamped, getPlan } from "./plans.server";
import {
  chargeReceipt,
  logReceiptDecision,
  receiptPhase,
} from "./receipts.server";
import {
  RENEWAL_CLAIM_LEASE_MS,
  decideRenewalAttempt,
  renewalAttemptPhase,
  renewalClaimPhase,
  renewalIdempotencyKey,
  type RenewalAttemptDecision,
  type RenewalAttemptPhase,
} from "./renewal-attempt.server";
import {
  getSubscriptionById,
  type PaymentRow,
  type SubscriptionRow,
} from "./subscription.server";

export { RENEWAL_CLAIM_LEASE_MS, renewalIdempotencyKey };

export type {
  ClaimPhase,
  RenewalAttemptConfig,
  RenewalAttemptDecision,
  RenewalAttemptPhase,
  RenewalSkipReason,
} from "./renewal-attempt.server";

/**
 * Automatic renewals.
 *
 * A renewal is a new charge for the period after the current one, made with
 * the stored method and no payer present. Each due subscription is claimed
 * with a conditional update before any provider call: the affected-row count
 * is the lock, so two overlapping passes cannot charge the same row twice and
 * no write transaction spans the network call. A final decline is a new
 * payment attempt with a new key, because a canceled provider payment cannot
 * be retried; a timeout keeps its key so the provider de-duplicates it.
 *
 * Renewals are on by default. BILLING_RENEWALS_ENABLED=false stops repeat
 * charges, for example while checkout is still being rolled out.
 */

/** One pass is bounded, like the pending sweep. */
export const RENEWAL_BATCH_SIZE = 25;

export type RenewalTickResult = {
  enabled: boolean;
  /** Due rows the selection pass saw. */
  selected: number;
  /** Rows this pass won the claim for. */
  claimed: number;
  /** Provider charged and the period advanced. */
  charged: number;
  /** Provider accepted the charge but has not confirmed it yet. */
  pending: number;
  /** Declined: the subscription is now past due, suspended, or rebind-required. */
  failed: number;
  /** Claim lost, already settled, or an attempt is awaiting the sweep. */
  skipped: number;
};

type RenewalOutcome = "charged" | "pending" | "failed" | "skipped";

function emptyResult(enabled: boolean): RenewalTickResult {
  return {
    enabled,
    selected: 0,
    claimed: 0,
    charged: 0,
    pending: 0,
    failed: 0,
    skipped: 0,
  };
}

/**
 * Due = active with the period ended, or past_due whose next attempt is
 * scheduled. Both need the not-cancelled flag, a stored method (a permanent
 * decline clears it, so `rebind_required` never qualifies) and a claim that
 * is absent or stale. `suspended`, `rebind_required`, `canceled` and
 * `incomplete` rows are never selected.
 */
function dueWhere(now: Date) {
  const staleBefore = new Date(now.getTime() - RENEWAL_CLAIM_LEASE_MS);
  const testIsReal = billingConfig().allowTestPayments;

  return and(
    eq(subscription.cancelAtPeriodEnd, false),
    ...(testIsReal ? [] : [eq(subscription.isTest, false)]),
    isNotNull(subscription.paymentMethodId),
    isNotNull(subscription.currentPeriodEnd),
    or(
      and(
        eq(subscription.status, "active"),
        lte(subscription.currentPeriodEnd, now),
      ),
      and(
        eq(subscription.status, "past_due"),
        isNotNull(subscription.nextRetryAt),
        lte(subscription.nextRetryAt, now),
      ),
    ),
    or(
      isNull(subscription.renewalClaimedAt),
      lt(subscription.renewalClaimedAt, staleBefore),
    ),
  );
}

/**
 * Claim one row before charging. The conditional update is the whole lock:
 * it only succeeds while the row is still due and its claim is absent or
 * stale. `changes !== 1` means another pass won and this one must skip.
 */
async function claimSubscription(
  subscriptionId: string,
  now: Date,
): Promise<boolean> {
  const claimed = await db
    .update(subscription)
    .set({ renewalClaimedAt: now })
    .where(and(eq(subscription.id, subscriptionId), dueWhere(now)))
    .run();

  return claimed.changes === 1;
}

/** Release only our own claim, never a newer one taken after the lease. */
async function releaseClaim(
  subscriptionId: string,
  claimedAt: Date,
): Promise<void> {
  await db
    .update(subscription)
    .set({ renewalClaimedAt: null })
    .where(
      and(
        eq(subscription.id, subscriptionId),
        eq(subscription.renewalClaimedAt, claimedAt),
      ),
    )
    .run();
}

function latestRenewalPayment(
  subscriptionId: string,
  periodIndex: number,
): Promise<PaymentRow | undefined> {
  return db
    .select()
    .from(payment)
    .where(
      and(
        eq(payment.subscriptionId, subscriptionId),
        eq(payment.kind, "renewal"),
        eq(payment.periodIndex, periodIndex),
      ),
    )
    .orderBy(desc(payment.attempt))
    .limit(1)
    .then((rows) => rows[0]);
}

async function createRenewalAttempt(
  row: SubscriptionRow,
  periodIndex: number,
  attempt: number,
  idempotencyKey: string,
  now: Date,
  charge: { amountMinor: number; currency: string },
): Promise<PaymentRow> {
  const attemptRow: PaymentRow = {
    id: randomUUID(),
    userId: row.userId,
    subscriptionId: row.id,
    kind: "renewal",
    periodIndex,
    attempt,
    providerPaymentId: null,
    idempotencyKey,
    status: "pending",
    amountMinor: charge.amountMinor,
    currency: charge.currency,
    confirmationUrl: null,
    isTest: false,
    cancellationParty: null,
    cancellationReason: null,
    failureReason: null,
    receiptState:
      billingConfig().fiscalMode === "provider" ? "pending" : "none",
    createdAt: now,
    updatedAt: now,
    settledAt: null,
  };

  await db.insert(payment).values(attemptRow);

  return attemptRow;
}

function periodLabel(date: Date): string {
  return formatRuDate(date);
}

/** The payer address a receipt needs; a renewal has no browser to ask. */
async function userEmail(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  return row?.email ?? null;
}

/**
 * Hand one decline to the dunning policy and log what it decided. A retryable
 * decline leaves the row `past_due` with the next attempt scheduled; a
 * permanent one clears the method and asks for a new card; an exhausted ladder
 * or expired window suspends it.
 */
async function recordDecline(
  subscriptionId: string,
  reason: string,
  now: Date,
  paymentRow: PaymentRow,
): Promise<void> {
  const outcome = await applyDunningFailure(subscriptionId, reason, now);

  if (!outcome) return;

  billingLog("renewal.decline", {
    subscriptionId,
    reason,
    status: outcome.status,
    retryCount: outcome.retryCount,
  });

  const subscriptionRow = await getSubscriptionById(subscriptionId);

  if (!subscriptionRow) return;

  // The payer learns about the decline, with the next attempt or the action
  // needed. An exhausted ladder also ends access, so it gets the suspension
  // notice; both are keyed, so a retried tick cannot repeat them.
  await sendChargeFailedEmail(
    subscriptionRow,
    { ...paymentRow, failureReason: reason },
    outcome,
  );

  if (outcome.status === "suspended") {
    await sendSubscriptionSuspendedEmail(subscriptionRow, now);
  }
}

/**
 * One structured line per attempt decision: the phase the row was in, the fact
 * that a pass decided, and the resulting create, reuse or skip. The skip
 * reason is the rejection, so a "nothing was charged" pass is explainable
 * without a second log. Only phase and reason names are carried.
 */
function logAttemptDecision(
  phase: RenewalAttemptPhase,
  decision: RenewalAttemptDecision,
): void {
  transitionLog({
    machine: "renewal",
    from: phase.kind,
    event: "attempt_decided",
    to: decision.kind === "skip" ? "skipped" : decision.kind,
    outcome: decision.kind === "skip" ? "rejected" : "applied",
    ...(decision.kind === "skip" ? { reason: decision.reason } : {}),
  });
}

/** The claim this pass asked for, and what the conditional update answered. */
function logClaimDecision(claimed: boolean, from: string): void {
  transitionLog({
    machine: "renewal",
    from,
    event: "claim_requested",
    to: claimed ? "claimed" : "claim_lost",
    outcome: claimed ? "applied" : "rejected",
    ...(claimed ? {} : { reason: "claim_lost" }),
  });
}

/**
 * Charge one claimed subscription. The payment row is written before the
 * provider call, so a timeout leaves evidence for the retry that reuses the
 * same key.
 */
async function renewOne(
  row: SubscriptionRow,
  now: Date,
): Promise<RenewalOutcome> {
  const periodStart = row.currentPeriodEnd;
  const nextPeriodIndex = row.periodIndex + 1;
  const latest = await latestRenewalPayment(row.id, nextPeriodIndex);
  const phase = renewalAttemptPhase(row, nextPeriodIndex, latest);
  const config = billingConfig();
  const decision = decideRenewalAttempt(phase, row, {
    now,
    configured: Boolean(config.shopId && config.secretKey),
    allowTestPayments: config.allowTestPayments,
  });

  logAttemptDecision(phase, decision);

  if (decision.kind === "skip") {
    // A succeeded attempt is never charged again; an attempt the provider
    // holds belongs to the pending sweep.
    billingLog("renewal.skipped", {
      subscriptionId: row.id,
      periodIndex: nextPeriodIndex,
      reason: decision.reason,
    });

    return "skipped";
  }

  // The decision only creates or reuses an attempt for a due row, which means
  // the period end and the stored method are present.
  if (!periodStart || !row.paymentMethodId) return "skipped";

  // A scheduled plan change is the price and interval of the next period.
  // Without one, the row's frozen amount wins: an old 1 990 ₽ subscription
  // renews at 1 990 ₽ until it is explicitly moved, and no migration rewrites
  // its price. A reused attempt keeps the amount it was created with; the
  // activation step only applies the pending plan when the charged amount
  // matches it, so a late provider result cannot silently change terms.
  const pendingPlan = row.pendingPlanId ? getPlan(row.pendingPlanId) : null;
  const chargeAmountMinor = pendingPlan?.amountMinor ?? row.amountMinor;
  const chargeCurrency = pendingPlan?.currency ?? row.currency;
  const chargeIntervalMonths =
    pendingPlan?.intervalMonths ?? (row.intervalMonths || 1);

  const periodEnd = addMonthsClamped(periodStart, chargeIntervalMonths);
  const attempt =
    decision.kind === "reuse"
      ? decision.payment
      : await createRenewalAttempt(
          row,
          nextPeriodIndex,
          decision.attempt,
          decision.idempotencyKey,
          now,
          { amountMinor: chargeAmountMinor, currency: chargeCurrency },
        );

  const plan = getPlan(row.planId);
  const chargePlanName = pendingPlan?.name ?? plan?.name ?? row.planId;
  const receipt = chargeReceipt({
    amountMinor: chargeAmountMinor,
    currency: chargeCurrency,
    customerEmail: await userEmail(row.userId),
    planName: chargePlanName,
    periodStart,
    periodEnd,
  });

  logReceiptDecision({
    flow: "renewal",
    from: receiptPhase("none", config.fiscalMode),
    decision: receipt,
  });

  // Receipts enabled and an address missing or a tax setting broken: the
  // provider is not called at all. The payment row records why, and the
  // dunning policy schedules the retry so the failure is visible instead of a
  // charge that silently went out without a receipt.
  if (receipt.kind === "blocked") {
    const reason = "receipt:" + receipt.reason;

    await db
      .update(payment)
      .set({
        status: "failed",
        failureReason: reason,
        receiptState: "failed",
        settledAt: now,
        updatedAt: now,
      })
      .where(eq(payment.id, attempt.id))
      .run();

    billingLog("receipt.blocked", {
      flow: "renewal",
      subscriptionId: row.id,
      paymentId: attempt.id,
      reason: receipt.reason,
    });

    await recordDecline(row.id, reason, now, attempt);

    billingLog("renewal.failed", {
      subscriptionId: row.id,
      paymentId: attempt.id,
      reason,
    });

    return "failed";
  }

  let providerPayment;

  try {
    providerPayment = await createRenewalPayment({
      amountMinor: chargeAmountMinor,
      currency: chargeCurrency,
      description:
        chargePlanName +
        ": продление подписки, " +
        periodLabel(periodStart) +
        " — " +
        periodLabel(periodEnd),
      idempotencyKey: attempt.idempotencyKey,
      paymentMethodId: row.paymentMethodId,
      metadata: {
        paymentId: attempt.id,
        subscriptionId: row.id,
        periodIndex: String(nextPeriodIndex),
      },
      receipt: receipt.kind === "receipt" ? receipt.receipt : undefined,
    });
  } catch (error) {
    if (!(error instanceof GatewayError)) throw error;

    if (error.retryable) {
      // Unknown outcome: keep the key and the row pending so the next pass
      // retries the same logical charge. The subscription stays active; access
      // already follows the clock, and a successful retry restores it.
      await db
        .update(payment)
        .set({
          failureReason: "gateway:" + error.kind,
          updatedAt: now,
        })
        .where(eq(payment.id, attempt.id))
        .run();

      billingLog("renewal.pending", {
        subscriptionId: row.id,
        paymentId: attempt.id,
        kind: error.kind,
      });

      return "pending";
    }

    const reason = "gateway:" + (error.code ?? error.kind);

    await db
      .update(payment)
      .set({
        status: "failed",
        failureReason: reason,
        receiptState: receipt.kind === "receipt" ? "failed" : "none",
        settledAt: now,
        updatedAt: now,
      })
      .where(eq(payment.id, attempt.id))
      .run();

    await recordDecline(row.id, reason, now, attempt);

    billingLog("renewal.failed", {
      subscriptionId: row.id,
      paymentId: attempt.id,
      reason,
    });

    return "failed";
  }

  await db
    .update(payment)
    .set({
      providerPaymentId: providerPayment.id,
      confirmationUrl: providerPayment.confirmationUrl,
      isTest: providerPayment.test,
      failureReason: null,
      // Settled by activation when the provider confirms the charge.
      receiptState:
        receipt.kind === "receipt"
          ? providerPayment.status === "canceled"
            ? "failed"
            : "pending"
          : "none",
      updatedAt: now,
    })
    .where(eq(payment.id, attempt.id))
    .run();

  if (providerPayment.status === "canceled") {
    const reason = providerPayment.cancellation?.reason ?? "canceled";
    // A merchant-cancelled payment is final, whatever its reason string says.
    const declineReason =
      providerPayment.cancellation?.party === "merchant"
        ? "merchant_canceled"
        : reason;

    await db
      .update(payment)
      .set({
        status: "canceled",
        cancellationParty: providerPayment.cancellation?.party ?? null,
        cancellationReason: providerPayment.cancellation?.reason ?? null,
        failureReason: reason,
        settledAt: now,
        updatedAt: now,
      })
      .where(eq(payment.id, attempt.id))
      .run();

    await recordDecline(row.id, declineReason, now, attempt);

    billingLog("renewal.failed", {
      subscriptionId: row.id,
      paymentId: attempt.id,
      reason,
    });

    return "failed";
  }

  if (providerPayment.status !== "succeeded") {
    // pending / waiting_for_capture: the sweep owns the rest.
    billingLog("renewal.pending", {
      subscriptionId: row.id,
      paymentId: attempt.id,
      providerStatus: providerPayment.status,
    });

    return "pending";
  }

  const outcome = await applyProviderPayment(attempt.id, providerPayment);

  if (outcome.status === "active") {
    billingLog("renewal.charged", {
      subscriptionId: row.id,
      paymentId: attempt.id,
      periodIndex: nextPeriodIndex,
      amountMinor: chargeAmountMinor,
      currency: chargeCurrency,
    });

    return "charged";
  }

  if (outcome.status === "stale") {
    // The payment settled for a period the subscription had already passed;
    // activation settled it without advancing. Nothing to retry.
    billingLog("renewal.skipped", {
      subscriptionId: row.id,
      paymentId: attempt.id,
      periodIndex: nextPeriodIndex,
      reason: "stale_period",
    });

    return "skipped";
  }

  if (outcome.status === "failed") {
    await recordDecline(row.id, outcome.reason, now, attempt);

    billingLog("renewal.failed", {
      subscriptionId: row.id,
      paymentId: attempt.id,
      reason: outcome.reason,
    });

    return "failed";
  }

  // test_payment: the provider flagged a charge for a non-test subscription.
  // Settle it but never extend access from it.
  billingLog("renewal.skipped", {
    subscriptionId: row.id,
    paymentId: attempt.id,
    reason: "test_payment",
  });

  return "skipped";
}

/**
 * One renewal pass: select due rows, claim each, charge, release. The claim
 * is released on every path (success, pending, failure, exception) so a later
 * pass can retry; a provider call never holds a database transaction open.
 */
export async function runRenewalTick(
  now: Date = new Date(),
): Promise<RenewalTickResult> {
  const config = billingConfig();

  if (!config.renewalsEnabled) return emptyResult(false);

  const result = emptyResult(true);

  if (!config.shopId || !config.secretKey) {
    billingLog("renewal.skipped", { reason: "not_configured" });

    return result;
  }

  const dueRows = await db
    .select()
    .from(subscription)
    .where(dueWhere(now))
    .orderBy(asc(subscription.currentPeriodEnd))
    .limit(RENEWAL_BATCH_SIZE);

  result.selected = dueRows.length;

  for (const row of dueRows) {
    // The phase is derived from the row the selection saw; the conditional
    // update below is still the lock, so losing it is a rejection, not a
    // reason to retry within this pass.
    const claimPhase = renewalClaimPhase(row, now);
    const claimed = await claimSubscription(row.id, now);

    logClaimDecision(claimed, claimPhase.kind);

    if (!claimed) {
      result.skipped += 1;

      billingLog("renewal.claim-lost", {
        subscriptionId: row.id,
        periodIndex: row.periodIndex,
      });

      continue;
    }

    result.claimed += 1;

    try {
      const outcome = await renewOne(row, now);

      result[outcome] += 1;
    } catch (error) {
      result.failed += 1;

      billingLog("renewal.failed", {
        subscriptionId: row.id,
        periodIndex: row.periodIndex,
        kind: error instanceof Error ? error.name : "unknown",
      });
    } finally {
      await releaseClaim(row.id, now);
    }
  }

  if (result.selected > 0) {
    billingLog("renewal.completed", {
      selected: result.selected,
      claimed: result.claimed,
      charged: result.charged,
      pending: result.pending,
      failed: result.failed,
      skipped: result.skipped,
    });
  }

  return result;
}
