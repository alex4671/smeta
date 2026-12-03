/**
 * Structured billing log: one JSON line per event, shaped like the auth audit
 * trail. It is deliberately boring: no card data, no stored method
 * identifiers, no provider credentials and no secrets. The scrub is a safety
 * net for a caller that passes a whole row by mistake.
 */

export type BillingLogEvent =
  | "checkout.started"
  | "checkout.reused"
  | "checkout.verify-failed"
  | "checkout.failed"
  | "checkout.ready"
  | "payment.pending"
  | "payment.activated"
  | "payment.card-not-saved"
  | "payment.test"
  | "payment.canceled"
  | "payment.abandoned"
  | "payment.failed"
  | "payment.mismatch"
  | "payment.stale"
  | "consent.recorded"
  | "consent.revoked"
  | "subscription.settled"
  | "subscription.cancel-now"
  | "subscription.resumed"
  | "subscription.resume-failed"
  | "refund.created"
  | "refund.succeeded"
  | "refund.pending"
  | "refund.failed"
  | "refund.mismatch"
  | "refund.retried"
  | "refund.batch"
  | "refund.skipped"
  | "receipt.blocked"
  | "referral.qualify-failed"
  | "referral.reward-failed"
  | "gateway.error"
  | "webhook.received"
  | "webhook.duplicate"
  | "webhook.ignored"
  | "webhook.rejected"
  | "webhook.applied"
  | "webhook.failed"
  | "sweep.completed"
  | "sweep.failed"
  | "sweep.skipped"
  | "renewal.charged"
  | "renewal.pending"
  | "renewal.decline"
  | "renewal.failed"
  | "renewal.skipped"
  | "renewal.claim-lost"
  | "renewal.completed"
  | "dunning.retry"
  | "dunning.suspended"
  | "dunning.rebind_required"
  | "dunning.skipped"
  | "mail.sent"
  | "mail.skipped"
  | "mail.failed"
  | "scheduler.started"
  | "scheduler.stopped"
  | "scheduler.unconfigured"
  | "scheduler.overdue"
  | "scheduler.tick.failed";

const SECRET_OR_CARD_KEY =
  /secret|token|password|authorization|api[-_]?key|card|cvv|cvc|payment[-_]?method[-_]?id|paymentMethodId/i;

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 3) return "[truncated]";
  if (value === null || typeof value !== "object") return value;

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((entry) => scrub(entry, depth + 1));
  }

  const cleaned: Record<string, unknown> = {};

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    cleaned[key] = SECRET_OR_CARD_KEY.test(key)
      ? "[redacted]"
      : scrub(entry, depth + 1);
  }

  return cleaned;
}

export function billingLog(
  event: BillingLogEvent,
  details: Record<string, unknown> = {},
) {
  console.info(
    JSON.stringify({
      scope: "billing",
      event,
      at: new Date().toISOString(),
      ...(scrub(details) as Record<string, unknown>),
    }),
  );
}
