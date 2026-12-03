/**
 * Product notification vocabulary. Every type here is pure: no database, no
 * mailer, no React, so the schema, the outbox and the account page can share
 * it without dragging a server module into the client bundle.
 */

/** The delivery channels the outbox knows how to represent. */
export const NOTIFICATION_CHANNELS = ["email", "telegram", "push"] as const;

export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * The delivery states. `pending` is due (or waiting for its digest),
 * `claimed` is owned by one tick under a lease, `sent` and `skipped` are
 * terminal, and `failed` retries until its attempt budget runs out.
 */
export type NotificationDeliveryState =
  | "pending"
  | "claimed"
  | "sent"
  | "failed"
  | "skipped";

/**
 * The events the product can turn into notifications today. The type is the
 * idempotency namespace: one event type for one object can exist only once.
 */
export type NotificationPayloads = {
  "estimate.viewed": {
    estimateTitle: string;
    /** A server-built link, never a request-derived origin. */
    estimateUrl: string;
    /** ISO timestamp; the template prints it as DD.MM.YYYY. */
    occurredAt?: string;
  };
  "estimate.approved": {
    estimateTitle: string;
    estimateUrl: string;
    /** Pre-formatted amount, e.g. "120 000 ₽". */
    amountLabel: string;
    clientName?: string;
    occurredAt?: string;
  };
  "estimate.rejected": {
    estimateTitle: string;
    estimateUrl: string;
    /** The customer's reason; already trimmed and bounded by the route. */
    reason: string;
    clientName?: string;
    occurredAt?: string;
  };
  "estimate.question": {
    estimateTitle: string;
    estimateUrl: string;
    /** The customer's question; already trimmed and bounded by the route. */
    comment: string;
    clientName?: string;
    occurredAt?: string;
  };
  "estimate.message": {
    estimateTitle: string;
    estimateUrl: string;
    /** The customer's portal message; already trimmed and bounded. */
    comment: string;
    clientName?: string;
    occurredAt?: string;
  };
  "payment.received": {
    /** Pre-formatted amount, e.g. "40 000 ₽". */
    amountLabel: string;
    estimateTitle?: string;
    estimateUrl?: string;
    /** e.g. "Перевод" or "Карта, оканчивающаяся на 4242". */
    methodLabel?: string;
    occurredAt?: string;
  };
  "schedule.due": {
    estimateTitle: string;
    /** A server-built link to the estimate, never a request-derived origin. */
    estimateUrl: string;
    taskTitle: string;
    /** DD.MM.YYYY, already formatted for the message. */
    dueDateLabel: string;
    /** How many days before the deadline; 0 means today. */
    daysBefore: number;
    occurredAt?: string;
  };
};

export type NotificationEventType = keyof NotificationPayloads;

export type NotificationPayload<T extends NotificationEventType> =
  NotificationPayloads[T];

export const NOTIFICATION_EVENT_TYPES = [
  "estimate.viewed",
  "estimate.approved",
  "estimate.rejected",
  "estimate.question",
  "estimate.message",
  "payment.received",
  "schedule.due",
] as const satisfies readonly NotificationEventType[];

export function isNotificationEventType(
  value: string,
): value is NotificationEventType {
  return (NOTIFICATION_EVENT_TYPES as readonly string[]).includes(value);
}

/** Per-user switches. Missing preference rows mean the defaults below. */
export type NotificationPreferences = {
  emailEnabled: boolean;
  telegramEnabled: boolean;
  pushEnabled: boolean;
  /** One email per digest period instead of one email per event. */
  digestEnabled: boolean;
};

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  emailEnabled: true,
  telegramEnabled: false,
  pushEnabled: false,
  digestEnabled: false,
};

/** One event plus its per-channel deliveries, returned by the emitter. */
export type EmitNotificationResult = {
  created: boolean;
  eventId: string;
  /** How many delivery rows this call inserted; zero for a duplicate. */
  deliveries: number;
};
