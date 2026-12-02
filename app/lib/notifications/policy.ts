import type {
  NotificationChannel,
  NotificationDeliveryState,
  NotificationEventType,
} from "./types";

/**
 * The outbox's timing and safety policy, kept pure so the retry ladder, the
 * rate limit and the digest window can be tested without a database or a
 * mailer.
 */

/** Five attempts, then the delivery stays failed and is not retried again. */
export const NOTIFICATION_MAX_ATTEMPTS = 5;

/**
 * Delay after a failed attempt. The first rung is short because a transient
 * mailer error should recover quickly; the last is hours away so a broken
 * mailbox does not produce a tight retry loop.
 */
export const NOTIFICATION_RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 60 * 60_000,
  6 * 60 * 60_000,
] as const;

/** The delay before the next attempt; attempts are 1-based after a claim. */
export function notificationRetryDelayMs(attempt: number): number {
  const index = Math.min(
    Math.max(0, attempt - 1),
    NOTIFICATION_RETRY_DELAYS_MS.length - 1,
  );

  return NOTIFICATION_RETRY_DELAYS_MS[index]!;
}

/** A delivery has attempts left while its count is below the budget. */
export function notificationShouldRetry(
  attempts: number,
  maxAttempts: number = NOTIFICATION_MAX_ATTEMPTS,
): boolean {
  return attempts < maxAttempts;
}

/** The next due time, or null when the attempt budget is exhausted. */
export function notificationNextAttemptAt(
  attempts: number,
  now: Date,
  maxAttempts: number = NOTIFICATION_MAX_ATTEMPTS,
): Date | null {
  if (!notificationShouldRetry(attempts, maxAttempts)) return null;

  return new Date(now.getTime() + notificationRetryDelayMs(attempts));
}

/**
 * One identical event must not produce a burst of messages. The outbox counts
 * deliveries already created for this user and channel inside the window, so
 * the limit is a property of the outbox rather than of any one caller.
 */
export function notificationRateLimited(
  recentCount: number,
  limitPerHour: number,
): boolean {
  if (limitPerHour <= 0) return false;

  return recentCount >= limitPerHour;
}

/**
 * Only the noisy view event is rate-limited. A payment or an approval is a
 * fact the contractor must not lose because an hour was busy, so those events
 * bypass the burst guard and rely on event idempotency alone.
 */
export function notificationRateLimitApplies(
  eventType: NotificationEventType,
): boolean {
  return eventType === "estimate.viewed";
}

/**
 * The start of the digest window that contains `now`. A fixed epoch-based
 * bucket makes the idempotency key stable and gives each user at most one
 * digest per period.
 */
export function digestBucketStart(now: Date, intervalMs: number): number {
  const width = Math.max(1, intervalMs);

  return Math.floor(now.getTime() / width) * width;
}

/** True when the user has not had a digest in the current window yet. */
export function digestDue(
  lastSentAt: Date | null,
  now: Date,
  intervalMs: number,
): boolean {
  if (lastSentAt === null) return true;

  return lastSentAt.getTime() < digestBucketStart(now, intervalMs);
}

/** Why a freshly created delivery never becomes due, or null when it does. */
export function deliverySkipReason(input: {
  channelEnabled: boolean;
  channelConfigured: boolean;
  rateLimited: boolean;
}): "channel_disabled" | "unconfigured" | "rate_limited" | null {
  if (!input.channelEnabled) return "channel_disabled";
  if (!input.channelConfigured) return "unconfigured";
  if (input.rateLimited) return "rate_limited";

  return null;
}

export type NotificationSendOutcome =
  | { status: "sent" }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

export type NotificationDeliveryUpdate = {
  state: NotificationDeliveryState;
  lastError: string | null;
  nextAttemptAt: Date | null;
};

/**
 * Translate one send result into the delivery row's next state. A skip is
 * terminal and never retried; a failure either schedules the next rung of the
 * ladder or becomes a terminal failure once the budget is spent.
 */
export function deliveryUpdateForOutcome(
  outcome: NotificationSendOutcome,
  attempts: number,
  now: Date,
  maxAttempts: number = NOTIFICATION_MAX_ATTEMPTS,
): NotificationDeliveryUpdate {
  if (outcome.status === "sent") {
    return { state: "sent", lastError: null, nextAttemptAt: null };
  }

  if (outcome.status === "skipped") {
    return {
      state: "skipped",
      lastError: outcome.reason,
      nextAttemptAt: null,
    };
  }

  return {
    state: "failed",
    lastError: outcome.error,
    nextAttemptAt: notificationNextAttemptAt(attempts, now, maxAttempts),
  };
}

/** The channels a user has switched on, in the canonical order. */
export function enabledChannels(input: {
  emailEnabled: boolean;
  telegramEnabled: boolean;
  pushEnabled: boolean;
}): NotificationChannel[] {
  const channels: NotificationChannel[] = [];

  if (input.emailEnabled) channels.push("email");
  if (input.telegramEnabled) channels.push("telegram");
  if (input.pushEnabled) channels.push("push");

  return channels;
}
