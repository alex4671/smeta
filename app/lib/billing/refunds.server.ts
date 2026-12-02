import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, inArray } from "drizzle-orm";

import {
  payment,
  refund,
  subscription as subscriptionTable,
  type PaymentStatus,
} from "../db/billing-schema";
import { user } from "../db/schema";
import { db } from "../db/db.server";
import { transitionLog } from "../state-machine";
import { billingLog } from "./billing-log.server";
import { billingConfig } from "./config.server";
import {
  createRefund,
  getRefund,
  GatewayError,
  type ProviderRefund,
} from "./gateway.server";
import { calculateProRataRefund, getPlan } from "./plans.server";
import {
  decideRefundApplication,
  refundPhase,
  refundPhaseForProvider,
} from "./money-state.server";
import {
  logReceiptDecision,
  receiptPhase,
  refundReceipt,
} from "./receipts.server";
import {
  getPaymentById,
  getSubscriptionForUser,
  revokeAutopaymentConsentTx,
  subscriptionPhase,
  transitionSubscription,
  type PaymentRow,
  type RefundRow,
  type SubscriptionRow,
} from "./subscription.server";

/**
 * Cancelling now, with a pro-rata refund.
 *
 * The refund is our record first and the provider's operation second: the row
 * is written before the call, keyed `refund:<paymentId>`, so a timeout leaves
 * something to retry instead of a refund that nobody remembers. There is
 * exactly one refund per payment (the schema enforces it), it is computed from
 * the frozen subscription amount over the current paid period, and it can
 * never exceed what the successful charge has left unrefunded.
 *
 * Stopping access never depends on the provider: the subscription is canceled
 * and the stored method and consent are cleared even when the refund call
 * fails and stays pending.
 */

/** One refund per payment; the key is stable across every retry. */
export function refundIdempotencyKey(paymentId: string): string {
  return "refund:" + paymentId;
}

/** A bounded pass keeps one slow provider from stalling the whole tick. */
export const REFUND_BATCH_SIZE = 25;

/**
 * YooKassa accepts a partial refund only when the amount left on the payment
 * is more than one ruble; otherwise the only accepted operation is a refund
 * of the whole remainder. A payer who cancels minutes after buying has almost
 * the whole period unused, so the pro-rata figure would leave a few kopeck
 * behind and the provider rejects it. Rounding up to the full remainder is the
 * only way that cancellation can settle, and it can never exceed what the
 * charge actually took.
 */
export const PROVIDER_MIN_REFUND_REMAINDER_MINOR = 100;

export function refundAmountForCancellation({
  chargeAmountMinor,
  alreadyRefundedMinor,
  unusedMinor,
}: {
  chargeAmountMinor: number;
  alreadyRefundedMinor: number;
  unusedMinor: number;
}): number {
  const remainingMinor = Math.max(0, chargeAmountMinor - alreadyRefundedMinor);

  if (remainingMinor === 0 || unusedMinor <= 0) return 0;

  const proRataMinor = Math.min(unusedMinor, remainingMinor);

  return remainingMinor - proRataMinor <= PROVIDER_MIN_REFUND_REMAINDER_MINOR
    ? remainingMinor
    : proRataMinor;
}

export type CancelNowRefund = {
  id: string;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
};

/**
 * Why a payment that the app did not activate is being refunded. Both cases
 * are real charges the provider accepted after our local row was already
 * closed: a superseded checkout page that was still payable, and a second
 * initial payment that arrived while the subscription was already active.
 */
export type StrayPaymentRefundReason =
  | "superseded_checkout"
  | "duplicate_initial";

export type StrayPaymentRefundOutcome =
  | { status: "refund"; refund: RefundRow }
  | {
      status: "skipped";
      reason:
        | "missing_provider_payment"
        | "missing_subscription"
        | "test_not_refundable";
    };

/** Why an immediate cancellation produced no refund row at all. */
export type NoRefundReason =
  | "no_successful_charge"
  | "test_charge"
  | "nothing_unused"
  | "missing_provider_payment";

export type CancelNowOutcome =
  | { status: "no_subscription" }
  | {
      status: "canceled";
      /** The moment access ended; `canceledAt` when it had already ended. */
      endedAt: Date;
      /** The stored refund, when one was needed. */
      refund: CancelNowRefund | null;
      /** Set only when no refund row exists. */
      noRefundReason: NoRefundReason | null;
    };

export type ApplyRefundOutcome =
  | { status: "succeeded" | "pending" | "canceled"; refundId: string }
  | {
      status: "mismatch";
      refundId: string;
      reason: "provider_refund_id" | "amount";
    }
  | { status: "not_found"; refundId: string };

export type RetryRefundsResult = {
  scanned: number;
  succeeded: number;
  pending: number;
  skipped: number;
};

function refundView(row: RefundRow): CancelNowRefund {
  return {
    id: row.id,
    amountMinor: row.amountMinor,
    currency: row.currency,
    status: row.status,
  };
}

export async function getRefundById(
  refundId: string,
): Promise<RefundRow | null> {
  const [row] = await db
    .select()
    .from(refund)
    .where(eq(refund.id, refundId))
    .limit(1);

  return row ?? null;
}

/** The row the provider's notification is about, if it is ours. */
export async function getRefundByProviderRefundId(
  providerRefundId: string,
): Promise<RefundRow | null> {
  const [row] = await db
    .select()
    .from(refund)
    .where(eq(refund.providerRefundId, providerRefundId))
    .limit(1);

  return row ?? null;
}

async function refundForPayment(paymentId: string): Promise<RefundRow | null> {
  const [row] = await db
    .select()
    .from(refund)
    .where(eq(refund.paymentId, paymentId))
    .limit(1);

  return row ?? null;
}

/**
 * The refund row for one payment, if any. Used by the return page to tell the
 * payer that a replaced checkout is being refunded instead of leaving them
 * with "contact support".
 */
export async function getRefundForPayment(
  paymentId: string,
): Promise<RefundRow | null> {
  return refundForPayment(paymentId);
}

/**
 * What has already been committed against a charge. A pending refund counts:
 * asking the provider twice for the same money is the failure this guards.
 */
async function refundedMinorForPayment(paymentId: string): Promise<number> {
  const rows = await db
    .select({ amountMinor: refund.amountMinor })
    .from(refund)
    .where(
      and(
        eq(refund.paymentId, paymentId),
        inArray(refund.status, ["pending", "succeeded"]),
      ),
    );

  return rows.reduce((total, row) => total + row.amountMinor, 0);
}

/**
 * A test charge moved no real money, so it is a refund source only when the
 * operator opted into treating test payments as real.
 */
async function latestRefundablePayment(
  subscriptionId: string,
): Promise<PaymentRow | null> {
  const testIsReal = billingConfig().allowTestPayments;
  const [row] = await db
    .select()
    .from(payment)
    .where(
      and(
        eq(payment.subscriptionId, subscriptionId),
        eq(payment.status, "succeeded"),
        ...(testIsReal ? [] : [eq(payment.isTest, false)]),
      ),
    )
    .orderBy(desc(payment.createdAt))
    .limit(1);

  return row ?? null;
}

/** Only used to explain why a test-only subscription has nothing to refund. */
async function latestSuccessfulPayment(
  subscriptionId: string,
): Promise<PaymentRow | null> {
  const [row] = await db
    .select()
    .from(payment)
    .where(
      and(
        eq(payment.subscriptionId, subscriptionId),
        eq(payment.status, "succeeded"),
      ),
    )
    .orderBy(desc(payment.createdAt))
    .limit(1);

  return row ?? null;
}

async function userEmail(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  return row?.email ?? null;
}

function planName(row: SubscriptionRow): string {
  return getPlan(row.planId)?.name ?? "Про";
}

function refundDescription(row: SubscriptionRow): string {
  return (
    planName(row) + ": возврат за неиспользованную часть оплаченного периода"
  );
}

/**
 * The central refund receipt builder, given the row and the refund amount. In
 * provider mode the item total is the partial refund, never the original
 * charge. A missing address or tax configuration blocks the provider call and
 * leaves the refund pending, so it is retried rather than sent without a
 * compliant receipt.
 */
function receiptFor(
  row: SubscriptionRow,
  email: string | null,
  amountMinor: number,
) {
  return refundReceipt({
    amountMinor,
    currency: row.currency,
    customerEmail: email,
    planName: planName(row),
    periodStart: row.currentPeriodStart ?? undefined,
    periodEnd: row.currentPeriodEnd ?? undefined,
  });
}

/**
 * Stop access now: cancel the row, forget the method and its summary, and
 * revoke the autopayment consent through the channel the user used. Idempotent,
 * and deliberately free of any provider call.
 */
async function stopAccessNow(
  row: SubscriptionRow,
  channel: string,
  now: Date,
): Promise<Date> {
  const endedAt = row.canceledAt ?? now;
  const { dunningDays } = billingConfig();
  const phase = subscriptionPhase(row, { now, dunningDays });
  const outcome = transitionSubscription({
    row,
    event: { type: "cancel_now", now },
    dunningDays,
  });

  // A repeated immediate cancellation is already terminal: the row, its
  // method and its revoked consent stay exactly as they were.
  if (!outcome.applied) {
    transitionLog({
      machine: "subscription",
      from: phase.name,
      event: "cancel_now",
      to: phase.name,
      outcome: "rejected",
      reason: outcome.reason,
    });

    return endedAt;
  }

  db.transaction(
    (tx) => {
      const written = tx
        .update(subscriptionTable)
        .set(outcome.next.patch)
        .where(
          and(
            eq(subscriptionTable.id, row.id),
            // Only the state this transition was derived from may be stopped.
            eq(subscriptionTable.status, row.status),
            eq(subscriptionTable.cancelAtPeriodEnd, row.cancelAtPeriodEnd),
          ),
        )
        .run();

      if (written.changes !== 1) return;

      revokeAutopaymentConsentTx(tx, row.userId, channel, now);
    },
    { behavior: "immediate" },
  );

  transitionLog({
    machine: "subscription",
    from: phase.name,
    event: "cancel_now",
    to: outcome.next.phase,
    outcome: "applied",
  });

  return endedAt;
}

type NewRefundInput = {
  payment: PaymentRow;
  subscription: SubscriptionRow;
  amountMinor: number;
  now: Date;
  /** Defaults to the pro-rata cancellation reason. */
  reason?: string;
};

/**
 * Write the one row for this payment before the provider is called. A racing
 * request loses the unique `paymentId` insert and reuses the winner's row, so
 * one payment can never produce two refunds.
 */
async function createRefundRow({
  payment: paymentRow,
  subscription,
  amountMinor,
  now,
  reason = "cancelled_now_pro_rata",
}: NewRefundInput): Promise<RefundRow> {
  const row: RefundRow = {
    id: randomUUID(),
    userId: subscription.userId,
    subscriptionId: subscription.id,
    paymentId: paymentRow.id,
    providerRefundId: null,
    idempotencyKey: refundIdempotencyKey(paymentRow.id),
    status: "pending",
    amountMinor,
    currency: paymentRow.currency,
    reason,
    receiptState:
      billingConfig().fiscalMode === "provider" ? "pending" : "none",
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };

  const inserted = await db
    .insert(refund)
    .values(row)
    .onConflictDoNothing()
    .returning();

  if (inserted.length > 0) return inserted[0];

  const existing = await refundForPayment(paymentRow.id);

  if (!existing) {
    throw new Error("Refund row conflicted but could not be read back.");
  }

  return existing;
}

/**
 * Apply the provider's copy of a refund. The provider object is authoritative;
 * duplicate notifications and a re-running retry both land here and change
 * state at most once. A refund whose amount disagrees is left pending and
 * logged rather than settled against the wrong figure.
 */
export async function applyProviderRefund(
  refundId: string,
  providerRefund: ProviderRefund,
  now: Date = new Date(),
): Promise<ApplyRefundOutcome> {
  const row = await getRefundById(refundId);

  if (!row) {
    transitionLog({
      machine: "refund",
      from: "none",
      event: "provider_refund_checked",
      to: "none",
      outcome: "rejected",
      reason: "not_found",
    });

    return { status: "not_found", refundId };
  }

  const stored = refundPhase(row);
  const decision = decideRefundApplication(
    row,
    providerRefund,
    billingConfig().fiscalMode,
  );
  const next = refundPhaseForProvider(row, decision);

  if (decision.kind === "mismatch") {
    billingLog("refund.mismatch", {
      refundId,
      reason: decision.reason,
    });

    transitionLog({
      machine: "refund",
      from: stored.phase,
      event: "provider_refund_checked",
      to: next.phase,
      outcome: "rejected",
      reason: decision.reason,
    });

    return { status: "mismatch", refundId, reason: decision.reason };
  }

  if (decision.kind === "already_succeeded") {
    transitionLog({
      machine: "refund",
      from: stored.phase,
      event: "provider_refund_checked",
      to: next.phase,
      outcome: "applied",
    });

    return { status: "succeeded", refundId };
  }

  await db
    .update(refund)
    .set({
      providerRefundId: decision.providerRefundId,
      status: decision.status,
      receiptState: decision.receiptState,
      completedAt: decision.status === "pending" ? null : now,
      updatedAt: now,
    })
    .where(eq(refund.id, refundId));

  billingLog(
    decision.status === "succeeded"
      ? "refund.succeeded"
      : decision.status === "canceled"
        ? "refund.failed"
        : "refund.pending",
    { refundId, amountMinor: row.amountMinor },
  );

  transitionLog({
    machine: "refund",
    from: stored.phase,
    event: "provider_refund_checked",
    to: next.phase,
    outcome: "applied",
  });

  return { status: decision.status, refundId };
}

type RefundAttempt = {
  row: RefundRow;
  providerPaymentId: string;
  subscription: SubscriptionRow;
  email: string | null;
  now: Date;
};

async function sendRefund({
  row,
  providerPaymentId,
  subscription,
  email,
  now,
}: RefundAttempt) {
  const receipt = receiptFor(subscription, email, row.amountMinor);
  const fiscalMode = billingConfig().fiscalMode;

  logReceiptDecision({
    flow: "refund",
    from: receiptPhase(row.receiptState, fiscalMode),
    decision: receipt,
  });

  if (receipt.kind === "blocked") {
    billingLog("refund.failed", { refundId: row.id, reason: receipt.reason });

    return null;
  }

  const providerRefund = await createRefund({
    providerPaymentId,
    amountMinor: row.amountMinor,
    currency: row.currency,
    idempotencyKey: row.idempotencyKey,
    description: refundDescription(subscription),
    receipt: receipt.kind === "receipt" ? receipt.receipt : undefined,
  });

  if (!providerRefund || typeof providerRefund.id !== "string") {
    // A provider answer without an identifier is not a refund; keep the row
    // pending so the scheduled retry can ask again.
    billingLog("refund.failed", {
      refundId: row.id,
      reason: "invalid_provider_refund",
    });

    return null;
  }

  const applied = await applyProviderRefund(row.id, providerRefund, now);

  return applied;
}

/**
 * Stop immediately and return the unused part of the paid period.
 *
 * The outcome is reported, never thrown, once the charge is known: a provider
 * failure leaves the refund `pending` and access still ends, because waiting on
 * a payment API must not keep a paid service running after the user asked it to
 * stop. Cancelling twice reuses the stored row and makes no second provider
 * call; retirement of a pending row belongs to `retryPendingRefunds`.
 */
export async function cancelNowWithRefund(
  userId: string,
  channel = "account",
  now: Date = new Date(),
): Promise<CancelNowOutcome> {
  const subscriptionRow = await getSubscriptionForUser(userId);

  if (!subscriptionRow) return { status: "no_subscription" };

  const wasCanceled = subscriptionRow.status === "canceled";
  const charge = await latestRefundablePayment(subscriptionRow.id);
  let refundRow = charge ? await refundForPayment(charge.id) : null;
  const priorRefundPhase = refundPhase(refundRow).phase;
  let noRefundReason: NoRefundReason | null = null;

  if (!charge) {
    const successful = await latestSuccessfulPayment(subscriptionRow.id);

    noRefundReason = successful ? "test_charge" : "no_successful_charge";
  } else if (!refundRow) {
    const alreadyRefunded = await refundedMinorForPayment(charge.id);
    const unusedMinor =
      subscriptionRow.currentPeriodStart && subscriptionRow.currentPeriodEnd
        ? calculateProRataRefund({
            amountMinor: subscriptionRow.amountMinor,
            periodStart: subscriptionRow.currentPeriodStart,
            periodEnd: subscriptionRow.currentPeriodEnd,
            at: now,
          })
        : 0;

    // The frozen amount sets the pro-rata figure; the charge caps it. A charge
    // already partly refunded can only give up its remainder, and the provider
    // requires the remainder left behind to be more than one ruble.
    const amountMinor = refundAmountForCancellation({
      chargeAmountMinor: charge.amountMinor,
      alreadyRefundedMinor: alreadyRefunded,
      unusedMinor,
    });

    if (amountMinor > 0 && !charge.providerPaymentId) {
      noRefundReason = "missing_provider_payment";
    } else if (amountMinor > 0) {
      refundRow = await createRefundRow({
        payment: charge,
        subscription: subscriptionRow,
        amountMinor,
        now,
      });

      billingLog("refund.created", {
        refundId: refundRow.id,
        paymentId: charge.id,
        amountMinor,
        currency: refundRow.currency,
      });
    } else {
      // Nothing is unused, or the charge is already fully accounted for. A zero
      // refund needs no row and no provider call; the cancellation is the whole
      // operation. It is chosen over a settled zero row so history does not
      // grow entries that never moved money.
      noRefundReason = "nothing_unused";
    }
  }

  transitionLog({
    machine: "refund",
    from: priorRefundPhase,
    event: "cancel_now_refund_decided",
    to: refundRow ? refundPhase(refundRow).phase : "none",
    outcome: refundRow ? "applied" : "rejected",
    ...(refundRow ? {} : { reason: noRefundReason ?? "nothing_unused" }),
  });

  const endedAt = await stopAccessNow(subscriptionRow, channel, now);

  billingLog("subscription.cancel-now", {
    subscriptionId: subscriptionRow.id,
    channel,
    refundId: refundRow?.id ?? null,
    reason: noRefundReason,
  });

  // One attempt per request while the row is new; a row that already exists and
  // a subscription that was already stopped are the retry path's business.
  if (
    refundRow &&
    charge?.providerPaymentId &&
    !wasCanceled &&
    !refundRow.providerRefundId
  ) {
    const email = await userEmail(userId);

    try {
      const applied = await sendRefund({
        row: refundRow,
        providerPaymentId: charge.providerPaymentId,
        subscription: subscriptionRow,
        email,
        now,
      });

      if (applied) refundRow = (await getRefundById(refundRow.id)) ?? refundRow;
    } catch (error) {
      // The row stays pending with its key; the tick retries it.
      billingLog("refund.failed", {
        refundId: refundRow.id,
        kind: error instanceof GatewayError ? error.kind : "unknown",
        retryable: error instanceof GatewayError ? error.retryable : true,
      });
    }
  }

  return {
    status: "canceled",
    endedAt,
    refund: refundRow ? refundView(refundRow) : null,
    noRefundReason,
  };
}

/**
 * Refund a real charge the app deliberately did not activate.
 *
 * A superseded checkout page can still be paid after the app has moved on,
 * and a second initial payment can settle while the subscription is already
 * active. Neither buys anything, so keeping the money is not an option. The
 * refund row is written first with the same one-per-payment idempotency key
 * the normal refund path uses; a provider outage leaves it pending for
 * `retryPendingRefunds`.
 */
export async function refundStrayPayment(
  paymentRow: PaymentRow,
  reason: StrayPaymentRefundReason,
  now: Date = new Date(),
): Promise<StrayPaymentRefundOutcome> {
  const config = billingConfig();

  // A test charge moved no real money; the test switch decides whether the
  // deployment treats it as a purchase at all.
  if (paymentRow.isTest && !config.allowTestPayments) {
    return { status: "skipped", reason: "test_not_refundable" };
  }

  if (!paymentRow.providerPaymentId) {
    return { status: "skipped", reason: "missing_provider_payment" };
  }

  const existing = await refundForPayment(paymentRow.id);

  // The unique payment id is the idempotency marker. A retry (webhook,
  // return page or sweep) must never write a second refund for one charge.
  if (existing) return { status: "refund", refund: existing };

  const subscriptionRow = await getSubscriptionForUser(paymentRow.userId);

  if (!subscriptionRow) {
    return { status: "skipped", reason: "missing_subscription" };
  }

  const refundRow = await createRefundRow({
    payment: paymentRow,
    subscription: subscriptionRow,
    // The whole charge is refunded: none of it bought access.
    amountMinor: paymentRow.amountMinor,
    now,
    reason,
  });

  const email = await userEmail(paymentRow.userId);

  try {
    await sendRefund({
      row: refundRow,
      providerPaymentId: paymentRow.providerPaymentId,
      subscription: subscriptionRow,
      email,
      now,
    });
  } catch (error) {
    // The row stays pending with its key; the scheduled retry owns it.
    billingLog("refund.failed", {
      refundId: refundRow.id,
      reason,
      kind: error instanceof GatewayError ? error.kind : "unknown",
      retryable: error instanceof GatewayError ? error.retryable : true,
    });
  }

  return {
    status: "refund",
    refund: (await getRefundById(refundRow.id)) ?? refundRow,
  };
}

/**
 * Finish refunds the provider has not confirmed yet: re-fetch the ones with an
 * identifier, re-create the ones without (same key, so the provider collapses
 * the duplicate). Bounded, and one failure never stops the rest.
 */
export async function retryPendingRefunds(
  now: Date = new Date(),
): Promise<RetryRefundsResult> {
  const result: RetryRefundsResult = {
    scanned: 0,
    succeeded: 0,
    pending: 0,
    skipped: 0,
  };
  const config = billingConfig();

  if (!config.shopId || !config.secretKey) {
    billingLog("refund.skipped", { reason: "not_configured" });

    return result;
  }

  const rows = await db
    .select()
    .from(refund)
    .where(eq(refund.status, "pending"))
    .orderBy(asc(refund.updatedAt))
    .limit(REFUND_BATCH_SIZE);

  for (const row of rows) {
    result.scanned += 1;

    const phase = refundPhase(row);
    const paymentRow = await getPaymentById(row.paymentId);
    const subscriptionRow = await getSubscriptionForUser(row.userId);
    // A stray charge is written as a refund only after the provider reported
    // it succeeded, even though the payment row itself was already closed as
    // `failed`/`superseded` or settled as a duplicate. The refund row is the
    // evidence that the money moved, so this retry must process it.
    const strayCharge =
      row.reason === "superseded_checkout" ||
      row.reason === "duplicate_initial";

    if (
      !paymentRow ||
      !subscriptionRow ||
      (paymentRow.isTest && !config.allowTestPayments) ||
      (paymentRow.status !== "succeeded" && !strayCharge) ||
      !paymentRow.providerPaymentId
    ) {
      result.skipped += 1;
      billingLog("refund.skipped", { refundId: row.id, reason: "no_charge" });

      continue;
    }

    let providerRefund: ProviderRefund;

    try {
      if (phase.awaitsProviderCopy && phase.providerRefundId) {
        providerRefund = await getRefund(phase.providerRefundId);
      } else {
        const receipt = receiptFor(
          subscriptionRow,
          await userEmail(row.userId),
          row.amountMinor,
        );

        logReceiptDecision({
          flow: "refund",
          from: receiptPhase(row.receiptState, config.fiscalMode),
          decision: receipt,
        });

        if (receipt.kind === "blocked") {
          result.skipped += 1;
          billingLog("refund.failed", {
            refundId: row.id,
            reason: receipt.reason,
          });

          continue;
        }

        providerRefund = await createRefund({
          providerPaymentId: paymentRow.providerPaymentId,
          amountMinor: row.amountMinor,
          currency: row.currency,
          idempotencyKey: row.idempotencyKey,
          description: refundDescription(subscriptionRow),
          receipt: receipt.kind === "receipt" ? receipt.receipt : undefined,
        });
      }

      const applied = await applyProviderRefund(row.id, providerRefund, now);

      if (applied.status === "succeeded") result.succeeded += 1;
      else result.pending += 1;

      billingLog("refund.retried", {
        refundId: row.id,
        outcome: applied.status,
      });
    } catch (error) {
      result.skipped += 1;
      billingLog("refund.failed", {
        refundId: row.id,
        kind: error instanceof GatewayError ? error.kind : "unknown",
        retryable: error instanceof GatewayError ? error.retryable : true,
      });
    }
  }

  if (result.scanned > 0) billingLog("refund.batch", { ...result });

  return result;
}
