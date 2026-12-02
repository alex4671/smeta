import type { PaymentRow, SubscriptionRow } from "./subscription.server";

/**
 * The pure renewal attempt policy.
 *
 * A renewal pass is a charge for the period after the current one. Before it
 * calls the provider it has to answer one question for each due subscription:
 * is there already an attempt for this period, and if so, what may be done
 * with it? That answer is derived here from the subscription, the period being
 * charged and the latest renewal payment row; nothing in this module touches
 * the database, the clock or the provider.
 *
 * Once decided, `runRenewalTick` is the persistence adapter: it writes the
 * new attempt, reuses the unresolved one, skips for the sweep or for manual
 * reconciliation, and keeps the conditional claim update that makes two
 * overlapping passes safe.
 *
 * | phase | stored signal | what a pass does |
 * | --- | --- | --- |
 * | none | no renewal payment for the period | create attempt 1 |
 * | unresolved_timeout | pending, no provider identifier | reuse the row and its key |
 * | awaiting_provider | pending, provider identifier | skip; the sweep owns it |
 * | succeeded_unadvanced | succeeded for the next period | skip; reconcile by hand |
 * | declined | failed or canceled | create the next attempt with a new key |
 * | stale | succeeded for a period the subscription has left | skip; nothing to charge |
 *
 * The succeeded split reads the subscription's `periodIndex`, not the payment
 * row alone: a charge for the period being renewed that the subscription never
 * advanced means money moved without access, which is a reconciliation case,
 * while a success for any other period cannot be charged again for this one.
 */

/** A claim older than this can be taken over: the process holding it died. */
export const RENEWAL_CLAIM_LEASE_MS = 5 * 60 * 1000;

/**
 * The key a renewal charge carries. It is stable for one subscription and one
 * period, so a timeout retry cannot bill twice. After a final decline the
 * provider's payment is immutable and canceled, so the next attempt gets a
 * new key (attempt 2 -> `renewal:<subscription>:<period>:retry:2`).
 */
export function renewalIdempotencyKey(
  subscriptionId: string,
  periodIndex: number,
  attempt = 1,
): string {
  const base = "renewal:" + subscriptionId + ":" + periodIndex;

  return attempt > 1 ? base + ":retry:" + attempt : base;
}

export type RenewalAttemptPhase =
  | { kind: "none" }
  | { kind: "unresolved_timeout"; attempt: PaymentRow }
  | { kind: "awaiting_provider"; attempt: PaymentRow }
  | { kind: "succeeded_unadvanced"; attempt: PaymentRow }
  | { kind: "declined"; attempt: PaymentRow }
  | { kind: "stale"; attempt: PaymentRow };

/**
 * Name the attempt that already exists for the period after the current one.
 *
 * `nextPeriodIndex` is the period being charged and `latest` is the newest
 * renewal payment for it. A failed or canceled provider payment is final and
 * can only be replaced; a pending one is either an unresolved timeout (its key
 * is the provider's de-duplication key) or a charge the sweep settles.
 */
export function renewalAttemptPhase(
  subscription: SubscriptionRow,
  nextPeriodIndex: number,
  latest: PaymentRow | undefined,
): RenewalAttemptPhase {
  if (!latest) return { kind: "none" };

  if (latest.status === "failed" || latest.status === "canceled") {
    return { kind: "declined", attempt: latest };
  }

  if (latest.status === "pending") {
    return latest.providerPaymentId
      ? { kind: "awaiting_provider", attempt: latest }
      : { kind: "unresolved_timeout", attempt: latest };
  }

  const forTheNextPeriod =
    nextPeriodIndex === subscription.periodIndex + 1 &&
    latest.periodIndex === nextPeriodIndex;

  return forTheNextPeriod
    ? { kind: "succeeded_unadvanced", attempt: latest }
    : { kind: "stale", attempt: latest };
}

export type RenewalSkipReason =
  | "already_succeeded"
  | "awaiting_provider"
  | "stale_period"
  | "test_payment"
  | "not_configured"
  | "not_due";

export type RenewalAttemptDecision =
  | { kind: "create"; attempt: number; idempotencyKey: string }
  | { kind: "reuse"; payment: PaymentRow }
  | { kind: "skip"; reason: RenewalSkipReason };

/** What a decision needs beyond the phase: the clock and the live switches. */
export type RenewalAttemptConfig = {
  now: Date;
  /** The shop id and secret are present, so a charge could go out. */
  configured: boolean;
  /** Whether a subscription flagged as a test charge may renew. */
  allowTestPayments: boolean;
};

function isDue(subscription: SubscriptionRow, now: Date): boolean {
  if (subscription.cancelAtPeriodEnd) return false;
  if (!subscription.paymentMethodId || !subscription.currentPeriodEnd) {
    return false;
  }

  if (subscription.status === "active") {
    return subscription.currentPeriodEnd.getTime() <= now.getTime();
  }

  if (subscription.status === "past_due") {
    return (
      subscription.nextRetryAt !== null &&
      subscription.nextRetryAt.getTime() <= now.getTime()
    );
  }

  return false;
}

/**
 * Decide what one due subscription may do with its attempt.
 *
 * Gates run before the phase: an unconfigured shop cannot charge at all, a
 * test subscription renews only while test payments are allowed, and a row the
 * clock no longer selects is not due. The attempt phase then says whether to
 * create the next key, reuse the unresolved one, or skip. Precedence matters
 * and is tested: configuration, then test mode, then due-ness, then the phase.
 */
export function decideRenewalAttempt(
  phase: RenewalAttemptPhase,
  subscription: SubscriptionRow,
  config: RenewalAttemptConfig,
): RenewalAttemptDecision {
  if (!config.configured) return { kind: "skip", reason: "not_configured" };

  if (subscription.isTest && !config.allowTestPayments) {
    return { kind: "skip", reason: "test_payment" };
  }

  if (!isDue(subscription, config.now)) {
    return { kind: "skip", reason: "not_due" };
  }

  switch (phase.kind) {
    case "none": {
      return attemptDecision(subscription, 1);
    }

    case "unresolved_timeout": {
      // A timeout or crash left the first attempt without a provider answer.
      // Its key is the provider's de-duplication key, so retrying with it
      // cannot bill twice.
      return { kind: "reuse", payment: phase.attempt };
    }

    case "awaiting_provider": {
      return { kind: "skip", reason: "awaiting_provider" };
    }

    case "succeeded_unadvanced": {
      // The money moved but the subscription never advanced; charging again
      // would bill twice. Leave it to manual reconciliation.
      return { kind: "skip", reason: "already_succeeded" };
    }

    case "declined": {
      // A canceled provider payment cannot be retried, so the next attempt
      // gets the next number and therefore a new key.
      return attemptDecision(subscription, phase.attempt.attempt + 1);
    }

    case "stale": {
      return { kind: "skip", reason: "stale_period" };
    }
  }
}

function attemptDecision(
  subscription: SubscriptionRow,
  attempt: number,
): RenewalAttemptDecision {
  const periodIndex = subscription.periodIndex + 1;

  return {
    kind: "create",
    attempt,
    idempotencyKey: renewalIdempotencyKey(
      subscription.id,
      periodIndex,
      attempt,
    ),
  };
}

/**
 * Whether the row's renewal claim is held or takeable.
 *
 * The lease is the age of `renewalClaimedAt`: a claim at or inside the lease
 * is held by another pass, one older than the lease belongs to a process that
 * died and may be taken over. The conditional update in `claimSubscription`
 * stays the lock; this only names the phase for the decision and the log.
 */
export type ClaimPhase =
  | { kind: "unclaimed" }
  | { kind: "claimed"; claimedAt: Date }
  | { kind: "lease_expired"; claimedAt: Date };

export function renewalClaimPhase(row: SubscriptionRow, now: Date): ClaimPhase {
  const claimedAt = row.renewalClaimedAt;

  if (!claimedAt) return { kind: "unclaimed" };

  return claimedAt.getTime() < now.getTime() - RENEWAL_CLAIM_LEASE_MS
    ? { kind: "lease_expired", claimedAt }
    : { kind: "claimed", claimedAt };
}
