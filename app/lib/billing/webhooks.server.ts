import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { billingEvent, payment } from "../db/billing-schema";
import { db } from "../db/db.server";
import {
  applyEstimateOnlinePayment,
  applyEstimatePaymentRefund,
  getEstimatePaymentByProviderId,
  getEstimateRefundByProviderRefundId,
} from "../payments/online.server";
import { transitionLog } from "../state-machine";
import { applyProviderPayment } from "./activation.server";
import { billingLog } from "./billing-log.server";
import { billingConfig } from "./config.server";
import { GatewayError, getPayment, getRefund } from "./gateway.server";
import {
  applyProviderRefund,
  getRefundByProviderRefundId,
} from "./refunds.server";
import { isAddressAllowed } from "./webhook-address.server";
import { webhookSourceAddress } from "./webhook-source.server";

/**
 * The provider's notification endpoint.
 *
 * Nothing in the body is trusted. The address allowlist is the first gate; the
 * body is parsed defensively only to learn which object to re-fetch; the
 * re-fetched object is what changes state, through the same activation code the
 * return page uses. Delivery is de-duplicated on event plus object id, and the
 * forensic row stores a sanitised summary (never the raw body, card data or a
 * stored method identifier).
 *
 * A webhook row is `received` when it is first written, `processed` when the
 * provider object has been applied, and a repeat delivery of a finished row is
 * a `duplicate` that is acknowledged without touching state. For webhook rows
 * `processedAt` is the completion timestamp, written at the end of the
 * operation; mail rows use the same column as a claim timestamp instead.
 */

/** A notification is a few hundred bytes; anything larger is not one. */
export const WEBHOOK_MAX_BODY_BYTES = 64 * 1024;

export type WebhookEventPhase = "received" | "processed" | "duplicate";

/**
 * The phase of one delivery after its insert has been attempted.
 *
 * `received` is a first delivery and owns the work. A second delivery is
 * `processed` when the earlier attempt finished — acknowledge it without
 * touching state — and `duplicate` when the earlier attempt died before
 * marking its row, in which case this request may finish the work.
 */
export function webhookEventPhase(
  row: { processedAt: Date | null } | null,
  inserted: boolean,
): WebhookEventPhase {
  if (inserted) return "received";

  return row?.processedAt ? "processed" : "duplicate";
}

/**
 * One lifecycle line per webhook decision: accepted-and-applied or rejected.
 * The decision carries names only, never the body, card data or a method id.
 */
function logWebhookDecision(input: {
  from: WebhookEventPhase | "none";
  event: string;
  to: WebhookEventPhase | "none";
  outcome: "applied" | "rejected";
  reason?: string;
}): void {
  transitionLog({
    machine: "webhook",
    from: input.from,
    event: input.event,
    to: input.to,
    outcome: input.outcome,
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  });
}

/**
 * Known event names and the kind of object they refer to. A refund
 * notification carries the refund object, so it is re-fetched from
 * `/refunds` and applied to the row we created before asking for it.
 */
type NotificationKind = "payment" | "refund";

const EVENT_KINDS: Record<string, NotificationKind> = {
  "payment.succeeded": "payment",
  "payment.waiting_for_capture": "payment",
  "payment.pending": "payment",
  "payment.canceled": "payment",
  "refund.succeeded": "refund",
};

type JsonRecord = Record<string, unknown>;

type NotificationEnvelope = {
  eventType: string;
  object: JsonRecord | null;
};

type SanitisedEvent = {
  event: string;
  objectId: string;
  status: string | null;
  amount: { value: string | null; currency: string | null } | null;
  test: boolean | null;
  createdAt: string | null;
};

function respond(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function methodNotAllowed(): Response {
  return Response.json(
    { status: "method_not_allowed" },
    {
      status: 405,
      headers: { Allow: "POST", "Cache-Control": "no-store" },
    },
  );
}

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseEnvelope(text: string): NotificationEnvelope | null {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }

  const record = asRecord(value);
  const eventType = asString(record?.event);

  if (!record || !eventType) return null;

  return { eventType, object: asRecord(record.object) };
}

/** The only fields of a notification we are willing to keep. */
function sanitise(
  eventType: string,
  objectId: string,
  object: JsonRecord | null,
): SanitisedEvent {
  const amount = asRecord(object?.amount);

  return {
    event: eventType,
    objectId,
    status: asString(object?.status),
    amount:
      amount === null
        ? null
        : {
            value: asString(amount.value),
            currency: asString(amount.currency),
          },
    test: typeof object?.test === "boolean" ? object.test : null,
    createdAt: asString(object?.created_at),
  };
}

/**
 * Re-fetch a payment and apply the provider's copy. Returns false when the
 * object is not ours (a notification for another shop, or an old test object);
 * that is not an error and must not change state.
 */
async function applyPaymentObject(providerPaymentId: string): Promise<boolean> {
  const providerPayment = await getPayment(providerPaymentId);
  const [row] = await db
    .select()
    .from(payment)
    .where(eq(payment.providerPaymentId, providerPayment.id))
    .limit(1);

  if (row) {
    const outcome = await applyProviderPayment(row.id, providerPayment);

    billingLog("webhook.applied", {
      paymentId: row.id,
      outcome: outcome.status,
    });

    return true;
  }

  // A provider payment id may belong to a customer's estimate payment rather
  // than a subscription. The same notification path applies it; the estimate
  // scenario never touches an entitlement.
  const estimatePayment = await getEstimatePaymentByProviderId(
    providerPayment.id,
  );

  if (!estimatePayment) return false;

  const outcome = await applyEstimateOnlinePayment(
    estimatePayment.id,
    providerPayment,
  );

  billingLog("webhook.applied", {
    estimatePaymentId: estimatePayment.id,
    outcome: outcome.status,
  });

  return true;
}

/**
 * Re-fetch a refund and apply the provider's copy to our row. The refund is
 * found by the provider identifier we stored when we created it; a refund for
 * another shop, or one we never asked for, is acknowledged and ignored. A
 * duplicate notification is also handled by `applyProviderRefund`, which does
 * not settle a refund twice.
 */
async function applyRefundObject(providerRefundId: string): Promise<boolean> {
  const providerRefund = await getRefund(providerRefundId);
  const row = await getRefundByProviderRefundId(providerRefund.id);

  if (row) {
    const outcome = await applyProviderRefund(row.id, providerRefund);

    billingLog("webhook.applied", {
      refundId: row.id,
      outcome: outcome.status,
    });

    return true;
  }

  // A customer's estimate refund lives in its own table and is applied by the
  // same notification handler, so a refund is tracked in one loop.
  const estimateRefund = await getEstimateRefundByProviderRefundId(
    providerRefund.id,
  );

  if (!estimateRefund) return false;

  const outcome = await applyEstimatePaymentRefund(
    estimateRefund.id,
    providerRefund,
  );

  billingLog("webhook.applied", {
    estimateRefundId: estimateRefund.id,
    outcome: outcome.status,
  });

  return true;
}

type RecordedEvent = {
  id: string;
  alreadyProcessed: boolean;
  duplicate: boolean;
  phase: WebhookEventPhase;
};

async function recordEvent(
  summary: SanitisedEvent,
): Promise<RecordedEvent | null> {
  const id = randomUUID();

  const inserted = await db
    .insert(billingEvent)
    .values({
      id,
      eventType: summary.event,
      objectId: summary.objectId,
      payload: JSON.stringify(summary),
      state: "received",
    })
    .onConflictDoNothing()
    .returning({ id: billingEvent.id });

  if (inserted.length > 0) {
    return {
      id: inserted[0].id,
      alreadyProcessed: false,
      duplicate: false,
      phase: webhookEventPhase(null, true),
    };
  }

  // A second delivery. If the first attempt finished, answer success without
  // touching state; if it died mid-flight, this attempt may finish the work.
  const [existing] = await db
    .select()
    .from(billingEvent)
    .where(
      and(
        eq(billingEvent.eventType, summary.event),
        eq(billingEvent.objectId, summary.objectId),
      ),
    )
    .limit(1);

  if (!existing) return null;

  return {
    id: existing.id,
    alreadyProcessed: existing.processedAt !== null,
    duplicate: true,
    phase: webhookEventPhase(existing, false),
  };
}

/**
 * Completion is recorded only after the provider object has been applied, so
 * a crash before this write leaves the row `received` and the provider's retry
 * (or the pending sweep) may finish it. A `received` row must never be treated
 * as already applied.
 */
async function markProcessed(eventId: string) {
  await db
    .update(billingEvent)
    .set({ processedAt: new Date(), state: "processed" })
    .where(eq(billingEvent.id, eventId));
}

export async function handleYooKassaWebhook(
  request: Request,
): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed();

  const config = billingConfig();
  const address = webhookSourceAddress(request);

  if (!isAddressAllowed(address, config.webhookIps)) {
    billingLog("webhook.rejected", { reason: "address" });
    logWebhookDecision({
      from: "none",
      event: "request",
      to: "none",
      outcome: "rejected",
      reason: "address",
    });

    return respond(403, { status: "forbidden" });
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "");

  if (
    Number.isFinite(declaredLength) &&
    declaredLength > WEBHOOK_MAX_BODY_BYTES
  ) {
    billingLog("webhook.rejected", { reason: "too_large" });
    logWebhookDecision({
      from: "none",
      event: "request",
      to: "none",
      outcome: "rejected",
      reason: "too_large",
    });

    return respond(413, { status: "payload_too_large" });
  }

  let text: string;

  try {
    text = await request.text();
  } catch {
    return respond(400, { status: "malformed" });
  }

  if (new TextEncoder().encode(text).length > WEBHOOK_MAX_BODY_BYTES) {
    billingLog("webhook.rejected", { reason: "too_large" });
    logWebhookDecision({
      from: "none",
      event: "request",
      to: "none",
      outcome: "rejected",
      reason: "too_large",
    });

    return respond(413, { status: "payload_too_large" });
  }

  const envelope = parseEnvelope(text);

  if (!envelope) {
    billingLog("webhook.rejected", { reason: "malformed" });
    logWebhookDecision({
      from: "none",
      event: "request",
      to: "none",
      outcome: "rejected",
      reason: "malformed",
    });

    return respond(400, { status: "malformed" });
  }

  const kind = EVENT_KINDS[envelope.eventType];

  // An unknown event is not an error: the provider may add one, and ignoring
  // it is safer than rejecting a notification we will see again tomorrow.
  if (!kind) {
    billingLog("webhook.ignored", { eventType: envelope.eventType });
    logWebhookDecision({
      from: "none",
      event: envelope.eventType,
      to: "none",
      outcome: "rejected",
      reason: "unknown_event",
    });

    return respond(200, { status: "ignored" });
  }

  const objectId = asString(envelope.object?.id);

  if (!objectId) {
    billingLog("webhook.rejected", { reason: "missing_object" });
    logWebhookDecision({
      from: "none",
      event: envelope.eventType,
      to: "none",
      outcome: "rejected",
      reason: "missing_object",
    });

    return respond(400, { status: "malformed" });
  }

  const summary = sanitise(envelope.eventType, objectId, envelope.object);
  let recorded: RecordedEvent | null;

  try {
    recorded = await recordEvent(summary);
  } catch (error) {
    billingLog("webhook.failed", {
      reason: "event_not_recorded",
      kind: error instanceof Error ? error.name : "unknown",
    });
    logWebhookDecision({
      from: "none",
      event: envelope.eventType,
      to: "none",
      outcome: "rejected",
      reason: "event_not_recorded",
    });

    return respond(500, { status: "retry" });
  }

  if (!recorded) {
    // The unique row disappeared between the insert conflict and the read;
    // let the provider retry rather than applying with no forensic trail.
    billingLog("webhook.failed", { reason: "event_missing" });
    logWebhookDecision({
      from: "none",
      event: envelope.eventType,
      to: "none",
      outcome: "rejected",
      reason: "event_missing",
    });

    return respond(500, { status: "retry" });
  }

  if (recorded.phase === "processed") {
    billingLog("webhook.duplicate", {
      eventType: envelope.eventType,
      objectId,
      processed: true,
    });
    logWebhookDecision({
      from: "processed",
      event: envelope.eventType,
      to: "processed",
      outcome: "rejected",
      reason: "already_processed",
    });

    return respond(200, { status: "duplicate" });
  }

  if (recorded.phase === "duplicate") {
    billingLog("webhook.duplicate", {
      eventType: envelope.eventType,
      objectId,
      processed: false,
    });
  } else {
    billingLog("webhook.received", {
      eventType: envelope.eventType,
      objectId,
    });
  }

  try {
    const known =
      kind === "payment"
        ? await applyPaymentObject(objectId)
        : await applyRefundObject(objectId);

    await markProcessed(recorded.id);

    logWebhookDecision({
      from: recorded.phase,
      event: envelope.eventType,
      to: "processed",
      outcome: "applied",
    });

    return respond(200, { status: known ? "ok" : "unknown_object" });
  } catch (error) {
    // Leave the event unprocessed: the provider's retry, or the pending sweep,
    // will finish the work once the provider answers.
    const failureKind = error instanceof GatewayError ? error.kind : "unknown";

    billingLog("webhook.failed", {
      eventType: envelope.eventType,
      objectId,
      kind: failureKind,
      retryable: error instanceof GatewayError ? error.retryable : true,
    });
    logWebhookDecision({
      from: recorded.phase,
      event: envelope.eventType,
      to: recorded.phase,
      outcome: "rejected",
      reason: failureKind,
    });

    return respond(503, { status: "retry" });
  }
}
