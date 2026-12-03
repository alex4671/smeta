/**
 * Outbound webhook vocabulary and the retry policy.
 *
 * The event names are the product events ticket 43 already writes into
 * `product_event`. Reusing that stream means every creation, send, open,
 * approval, payment and act path is covered once, in the database, instead of
 * each route remembering to call a webhook emitter.
 *
 * Delivery is at-least-once. The receiver's idempotency key is the delivery
 * id, which is stable across every retry of the same endpoint and event.
 */

export const WEBHOOK_EVENT_TYPES = [
  "estimate.created",
  "estimate.sent",
  "estimate.viewed",
  "estimate.approved",
  "estimate.payment_received",
  "estimate.act_issued",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export function isWebhookEventType(value: unknown): value is WebhookEventType {
  return (
    typeof value === "string" &&
    (WEBHOOK_EVENT_TYPES as readonly string[]).includes(value)
  );
}

export const WEBHOOK_EVENT_LABELS: Record<WebhookEventType, string> = {
  "estimate.created": "Смета создана",
  "estimate.sent": "Смета отправлена",
  "estimate.viewed": "Смету открыли",
  "estimate.approved": "Смета согласована",
  "estimate.payment_received": "Оплата получена",
  "estimate.act_issued": "Акт выставлен",
};

/**
 * An endpoint subscribes either to every event ("*") or to a subset stored as
 * a comma-separated list. An empty selection is all events: the checkbox
 * group starts fully selected, and a stored legacy row with no events should
 * not silently receive nothing.
 */
export function normalizeWebhookEvents(
  input: readonly string[] | undefined,
): WebhookEventType[] | "*" {
  if (!input || input.length === 0) return "*";
  if (input.includes("*")) return "*";

  const wanted = new Set(input.filter(isWebhookEventType));

  return WEBHOOK_EVENT_TYPES.filter((event) => wanted.has(event));
}

export function formatWebhookEvents(
  events: readonly WebhookEventType[] | "*",
): string {
  return events === "*" ? "*" : events.join(",");
}

export function parseWebhookEvents(stored: string): WebhookEventType[] | "*" {
  const trimmed = stored.trim();

  if (trimmed === "" || trimmed === "*") return "*";

  return normalizeWebhookEvents(trimmed.split(","));
}

/** Whether an endpoint wants this event. */
export function endpointSubscribes(stored: string, event: string): boolean {
  const events = parseWebhookEvents(stored);

  return events === "*" || (events as string[]).includes(event);
}

/**
 * The retry ladder in seconds. Five attempts over roughly nine hours, which
 * covers a receiver deploy or a short outage without hammering a permanently
 * broken URL. The attempt count includes the first send, so delay index is
 * attempts - 1.
 */
export const WEBHOOK_RETRY_DELAYS_SECONDS = [60, 300, 1_800, 7_200, 21_600];

export const WEBHOOK_MAX_ATTEMPTS = 5;

export type WebhookDeliveryState =
  | "pending"
  | "claimed"
  | "sent"
  | "failed"
  | "skipped";

export function nextWebhookAttemptAt(attempts: number, now: Date): Date | null {
  if (attempts >= WEBHOOK_MAX_ATTEMPTS) return null;

  const seconds =
    WEBHOOK_RETRY_DELAYS_SECONDS[attempts - 1] ??
    WEBHOOK_RETRY_DELAYS_SECONDS.at(-1) ??
    60;

  return new Date(now.getTime() + seconds * 1_000);
}

/** A 2xx is the only success. Every other status is retried. */
export function webhookDeliverySucceeded(status: number | null): boolean {
  return status !== null && status >= 200 && status < 300;
}

export function isWebhookDeliveryDue(
  state: WebhookDeliveryState,
  nextAttemptAt: Date | null,
  leaseUntil: Date | null,
  now: Date,
): boolean {
  if (state === "claimed") {
    return leaseUntil !== null && leaseUntil.getTime() <= now.getTime();
  }

  return (
    (state === "pending" || state === "failed") &&
    nextAttemptAt !== null &&
    nextAttemptAt.getTime() <= now.getTime()
  );
}

/** The envelope every delivery posts. Versioned so a receiver can branch. */
export const WEBHOOK_API_VERSION = "2026-12-03";

export type WebhookEstimateSnapshot = {
  id: string;
  title: string;
  number: string | null;
  status: string;
  clientId: string | null;
  objectId: string | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  totalMinor: number;
  createdAt: string;
  updatedAt: string;
};

export type WebhookPaymentSnapshot = {
  id: string;
  amountMinor: number;
  paidAt: string;
  method: string;
  status: string;
  provider: string | null;
};

export type WebhookActSnapshot = {
  id: string;
  number: string;
  documentDate: string;
  periodStart: string;
  periodEnd: string;
  amountMinor: number;
  percentBasisPoints: number;
};

export type WebhookPayload = {
  id: string;
  type: WebhookEventType;
  occurredAt: string;
  apiVersion: typeof WEBHOOK_API_VERSION;
  data: {
    estimate: WebhookEstimateSnapshot | null;
    payment?: WebhookPaymentSnapshot | null;
    act?: WebhookActSnapshot | null;
  };
};

/** A stable body: no key order or whitespace drift between signing and send. */
export function serializeWebhookPayload(payload: WebhookPayload): string {
  return JSON.stringify(payload);
}

export const WEBHOOK_SIGNATURE_HEADER = "x-smeta-signature";
export const WEBHOOK_EVENT_HEADER = "x-smeta-event";
export const WEBHOOK_DELIVERY_HEADER = "x-smeta-delivery";
export const WEBHOOK_TIMESTAMP_HEADER = "x-smeta-timestamp";

/** The value a receiver recomputes: `t=<unix>,v1=<hex hmac>`. */
export function webhookSignatureHeader(
  timestampSeconds: number,
  signatureHex: string,
): string {
  return "t=" + timestampSeconds + ",v1=" + signatureHex;
}

/** The exact bytes the HMAC covers; documented in docs/integrations.md. */
export function webhookSignedContent(
  timestampSeconds: number,
  body: string,
): string {
  return timestampSeconds + "." + body;
}
