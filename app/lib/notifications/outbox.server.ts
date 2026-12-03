import { randomUUID } from "node:crypto";

import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";

import {
  notificationDelivery,
  notificationEvent,
} from "../db/notifications-schema";
import { db } from "../db/db.server";
import { user } from "../db/schema";
import { deliverTelegramNotification } from "../telegram/notification.server";
import { deliverStubChannel } from "./channels.server";
import {
  notificationChannelConfigured,
  notificationConfig,
} from "./config.server";
import {
  digestItemForEvent,
  sendNotificationDigestEmail,
  sendNotificationEventEmail,
  type NotificationRecipient,
} from "./email.server";
import {
  deliverySkipReason,
  deliveryUpdateForOutcome,
  digestBucketStart,
  digestDue,
  notificationRateLimitApplies,
  notificationRateLimited,
  type NotificationDeliveryUpdate,
  type NotificationSendOutcome,
} from "./policy";
import {
  digestUsers,
  getNotificationPreferences,
  markNotificationDigestSent,
  notificationPreferencesByUser,
} from "./preferences.server";
import {
  isNotificationEventType,
  NOTIFICATION_CHANNELS,
  type EmitNotificationResult,
  type NotificationChannel,
  type NotificationDeliveryState,
  type NotificationEventType,
  type NotificationPayloads,
  type NotificationPayload,
} from "./types";

/**
 * The product outbox.
 *
 * Emitting is one short transaction: the event is unique on type plus object,
 * and each channel gets exactly one delivery row. Sending is a separate
 * in-process tick that claims due rows under a lease, sends, and settles. A
 * claim is written before the provider call, so a second tick cannot pick the
 * same row while the first is still working. If the process dies mid-send the
 * lease expires, but the Nightmail idempotency key is the delivery id, so the
 * retry cannot produce a second message.
 *
 * Product notifications never share `billing_event` and never send billing
 * mail. The billing notices keep their own claim marker and their own rules.
 */

type LogEvent =
  | "notification.emitted"
  | "notification.duplicate"
  | "notification.sent"
  | "notification.skipped"
  | "notification.failed"
  | "notification.claim-lost"
  | "notification.digest-sent"
  | "notification.tick.completed"
  | "notification.tick.failed"
  | "notification.scheduler.started"
  | "notification.scheduler.stopped";

/** One JSON line per outbox decision; names only, no recipients or payloads. */
export function notificationLog(
  event: LogEvent,
  details: Record<string, unknown> = {},
): void {
  console.info(
    JSON.stringify({
      scope: "notifications",
      event,
      at: new Date().toISOString(),
      ...details,
    }),
  );
}

/**
 * Emit one product event. The call is idempotent on `eventType` plus
 * `objectId`: a repeated route, a duplicate webhook or a retried action gets
 * `created: false` and writes no second notification.
 *
 * Callers in later tickets should build `objectId` from the object's stable
 * identifier plus the event's natural version (for example an approval id) so
 * a genuinely new event is not mistaken for the old one.
 */
export async function emitNotification<T extends NotificationEventType>(input: {
  userId: string;
  eventType: T;
  objectId: string;
  payload: NotificationPayload<T>;
}): Promise<EmitNotificationResult> {
  const now = new Date();
  const config = notificationConfig();
  const preferences = await getNotificationPreferences(input.userId);
  const recent = await recentDeliveries(input.userId, now);
  const enabled = {
    email: preferences.emailEnabled,
    telegram: preferences.telegramEnabled,
    push: preferences.pushEnabled,
  } as const;

  const eventId = randomUUID();

  const outcome = db.transaction((tx): EmitNotificationResult => {
    const inserted = tx
      .insert(notificationEvent)
      .values({
        id: eventId,
        userId: input.userId,
        eventType: input.eventType,
        objectId: input.objectId,
        payload: JSON.stringify(input.payload),
        createdAt: now,
      })
      .onConflictDoNothing()
      .run();

    if (inserted.changes === 0) {
      const [existing] = tx
        .select({ id: notificationEvent.id })
        .from(notificationEvent)
        .where(
          and(
            eq(notificationEvent.eventType, input.eventType),
            eq(notificationEvent.objectId, input.objectId),
          ),
        )
        .all();

      return {
        created: false,
        eventId: existing?.id ?? "",
        deliveries: 0,
      };
    }

    const rows = NOTIFICATION_CHANNELS.map((channel) => {
      const channelEnabled = enabled[channel];
      const configured = notificationChannelConfigured(channel);
      const skipReason = deliverySkipReason({
        channelEnabled,
        channelConfigured: configured,
        rateLimited:
          notificationRateLimitApplies(input.eventType) &&
          notificationRateLimited(
            recent.get(channel) ?? 0,
            config.rateLimitPerHour,
          ),
      });

      return {
        id: randomUUID(),
        eventId,
        userId: input.userId,
        channel,
        state: (skipReason === null
          ? "pending"
          : "skipped") as NotificationDeliveryState,
        attempts: 0,
        nextAttemptAt: skipReason === null ? now : null,
        lastError: skipReason,
        createdAt: now,
        updatedAt: now,
      };
    });

    tx.insert(notificationDelivery).values(rows).run();

    return { created: true, eventId, deliveries: rows.length };
  });

  if (outcome.created) {
    notificationLog("notification.emitted", {
      eventType: input.eventType,
      eventId: outcome.eventId,
      deliveries: outcome.deliveries,
    });
  } else {
    notificationLog("notification.duplicate", {
      eventType: input.eventType,
      eventId: outcome.eventId,
    });
  }

  return outcome;
}

/** Deliveries created for this user in the last hour, grouped by channel. */
async function recentDeliveries(
  userId: string,
  now: Date,
): Promise<Map<NotificationChannel, number>> {
  const since = new Date(now.getTime() - 60 * 60_000);
  const rows = await db
    .select({
      channel: notificationDelivery.channel,
      count: sql<number>`count(*)`,
    })
    .from(notificationDelivery)
    .where(
      and(
        eq(notificationDelivery.userId, userId),
        gte(notificationDelivery.createdAt, since),
      ),
    )
    .groupBy(notificationDelivery.channel);

  return new Map(rows.map((row) => [row.channel, Number(row.count)] as const));
}

type ClaimedDelivery = typeof notificationDelivery.$inferSelect;
type EventRow = typeof notificationEvent.$inferSelect;

type TickResult = {
  scanned: number;
  sent: number;
  skipped: number;
  failed: number;
  digests: number;
};

/**
 * Claim one delivery under a lease. The condition is the whole concurrency
 * control: only a pending/failed row that is due, or a claimed row whose lease
 * expired, can be taken. The attempts counter moves in the same update.
 */
async function claimDelivery(
  deliveryId: string,
  now: Date,
  claimToken: string,
  config: ReturnType<typeof notificationConfig>,
): Promise<ClaimedDelivery | null> {
  const leaseUntil = new Date(now.getTime() + config.leaseMs);
  const [row] = await db
    .update(notificationDelivery)
    .set({
      state: "claimed",
      claimToken,
      claimedAt: now,
      leaseUntil,
      attempts: sql`${notificationDelivery.attempts} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(notificationDelivery.id, deliveryId),
        or(
          and(
            inArray(notificationDelivery.state, ["pending", "failed"]),
            lte(notificationDelivery.nextAttemptAt, now),
          ),
          and(
            eq(notificationDelivery.state, "claimed"),
            lte(notificationDelivery.leaseUntil, now),
          ),
        ),
      ),
    )
    .returning();

  return row ?? null;
}

/** Settle one claimed delivery with the outcome of the send. */
async function finishDelivery(
  delivery: ClaimedDelivery,
  outcome: NotificationSendOutcome,
  now: Date,
  config: ReturnType<typeof notificationConfig>,
  digestId: string | null = null,
): Promise<void> {
  const update: NotificationDeliveryUpdate = deliveryUpdateForOutcome(
    outcome,
    delivery.attempts,
    now,
    config.maxAttempts,
  );

  await db
    .update(notificationDelivery)
    .set({
      state: update.state,
      lastError: update.lastError,
      nextAttemptAt: update.nextAttemptAt,
      claimToken: null,
      claimedAt: null,
      leaseUntil: null,
      sentAt: update.state === "sent" ? now : null,
      digestId,
      updatedAt: now,
    })
    .where(
      and(
        eq(notificationDelivery.id, delivery.id),
        eq(notificationDelivery.claimToken, delivery.claimToken ?? ""),
      ),
    )
    .run();
}

function parsePayload(
  payload: string,
): NotificationPayloads[NotificationEventType] | null {
  try {
    const value = JSON.parse(payload) as unknown;

    if (typeof value !== "object" || value === null) return null;

    return value as NotificationPayloads[NotificationEventType];
  } catch {
    return null;
  }
}

async function recipientForUser(
  userId: string,
): Promise<NotificationRecipient | null> {
  const [row] = await db
    .select({ email: user.email, name: user.name })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!row?.email) return null;

  return { email: row.email, name: row.name?.trim() || undefined };
}

/**
 * Send a claimed event delivery and settle its row. A missing recipient or an
 * unconfigured channel is a skip; a provider error is a failed attempt whose
 * retry time comes from the shared backoff ladder.
 */
async function processDelivery(
  delivery: ClaimedDelivery,
  event: EventRow,
  now: Date,
  config: ReturnType<typeof notificationConfig>,
  result: TickResult,
): Promise<void> {
  if (!isNotificationEventType(event.eventType)) {
    await finishDelivery(
      delivery,
      { status: "skipped", reason: "unknown_event" },
      now,
      config,
    );
    result.skipped += 1;
    return;
  }

  const payload = parsePayload(event.payload);

  if (payload === null) {
    await finishDelivery(
      delivery,
      { status: "skipped", reason: "invalid_payload" },
      now,
      config,
    );
    result.skipped += 1;
    return;
  }

  let outcome: NotificationSendOutcome;

  try {
    if (delivery.channel === "email") {
      const recipient = await recipientForUser(delivery.userId);

      if (!recipient) {
        outcome = { status: "skipped", reason: "no_recipient" };
      } else {
        await sendNotificationEventEmail({
          eventType: event.eventType,
          payload,
          deliveryId: delivery.id,
          recipient,
        });
        outcome = { status: "sent" };
      }
    } else if (delivery.channel === "telegram") {
      outcome = await deliverTelegramNotification({
        userId: delivery.userId,
        eventType: event.eventType,
        payload,
      });
    } else {
      outcome = await deliverStubChannel(delivery.channel);
    }
  } catch (error) {
    outcome = {
      status: "failed",
      error: error instanceof Error ? error.name : "unknown",
    };
  }

  await finishDelivery(delivery, outcome, now, config);

  if (outcome.status === "sent") {
    result.sent += 1;
    notificationLog("notification.sent", {
      channel: delivery.channel,
      eventType: event.eventType,
      deliveryId: delivery.id,
    });
  } else if (outcome.status === "skipped") {
    result.skipped += 1;
    notificationLog("notification.skipped", {
      channel: delivery.channel,
      eventType: event.eventType,
      deliveryId: delivery.id,
      reason: outcome.reason,
    });
  } else {
    result.failed += 1;
    notificationLog("notification.failed", {
      channel: delivery.channel,
      eventType: event.eventType,
      deliveryId: delivery.id,
      reason: outcome.error,
    });
  }
}

/**
 * One digest pass for each opted-in user whose window is open. The digest is
 * one email over every due event email delivery for that user; each included
 * delivery is marked sent with the same digest id, so it can never be sent
 * again. If there are no eligible deliveries, no window is consumed.
 */
async function runDigestPass(
  now: Date,
  config: ReturnType<typeof notificationConfig>,
  result: TickResult,
): Promise<void> {
  for (const preference of await digestUsers()) {
    if (!digestDue(preference.digestLastSentAt, now, config.digestIntervalMs)) {
      continue;
    }

    const candidates = await db
      .select({ delivery: notificationDelivery, event: notificationEvent })
      .from(notificationDelivery)
      .innerJoin(
        notificationEvent,
        eq(notificationDelivery.eventId, notificationEvent.id),
      )
      .where(
        and(
          eq(notificationDelivery.userId, preference.userId),
          eq(notificationDelivery.channel, "email"),
          or(
            and(
              inArray(notificationDelivery.state, ["pending", "failed"]),
              lte(notificationDelivery.nextAttemptAt, now),
            ),
            and(
              eq(notificationDelivery.state, "claimed"),
              lte(notificationDelivery.leaseUntil, now),
            ),
          ),
        ),
      )
      .orderBy(asc(notificationDelivery.createdAt))
      .limit(config.batchSize);

    if (candidates.length === 0) continue;

    const claimToken = randomUUID();
    const claimed: { delivery: ClaimedDelivery; event: EventRow }[] = [];

    for (const candidate of candidates) {
      const delivery = await claimDelivery(
        candidate.delivery.id,
        now,
        claimToken,
        config,
      );

      if (delivery) claimed.push({ delivery, event: candidate.event });
    }

    if (claimed.length === 0) continue;

    result.scanned += claimed.length;

    const recipient = await recipientForUser(preference.userId);

    if (!recipient) {
      for (const entry of claimed) {
        await finishDelivery(
          entry.delivery,
          { status: "skipped", reason: "no_recipient" },
          now,
          config,
        );
      }
      result.skipped += claimed.length;
      continue;
    }

    const items = [];
    const included: typeof claimed = [];

    for (const entry of claimed) {
      if (!isNotificationEventType(entry.event.eventType)) {
        await finishDelivery(
          entry.delivery,
          { status: "skipped", reason: "unknown_event" },
          now,
          config,
        );
        result.skipped += 1;
        continue;
      }

      const payload = parsePayload(entry.event.payload);

      if (payload === null) {
        await finishDelivery(
          entry.delivery,
          { status: "skipped", reason: "invalid_payload" },
          now,
          config,
        );
        result.skipped += 1;
        continue;
      }

      items.push(digestItemForEvent(entry.event.eventType, payload));
      included.push(entry);
    }

    if (included.length === 0) continue;

    const bucketStart = digestBucketStart(now, config.digestIntervalMs);
    const digestId = "digest:" + preference.userId + ":" + bucketStart;

    try {
      await sendNotificationDigestEmail({
        userId: preference.userId,
        bucketStart,
        recipient,
        items,
      });

      for (const entry of included) {
        await finishDelivery(
          entry.delivery,
          { status: "sent" },
          now,
          config,
          digestId,
        );
      }

      await markNotificationDigestSent(preference.userId, now);

      result.sent += included.length;
      result.digests += 1;
      notificationLog("notification.digest-sent", {
        userId: preference.userId,
        deliveries: included.length,
        bucketStart,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.name : "unknown";

      for (const entry of included) {
        await finishDelivery(
          entry.delivery,
          { status: "failed", error: reason },
          now,
          config,
        );
      }

      result.failed += included.length;
      notificationLog("notification.failed", {
        channel: "email",
        reason,
        digest: true,
      });
    }
  }
}

type Candidate = { delivery: ClaimedDelivery; event: EventRow };

/**
 * One outbox tick: digest users first, then every other due delivery. The
 * order keeps a digest user's email deliveries out of the individual path;
 * the individual path also checks the preference as a second guard.
 */
export async function runNotificationTick(
  now: Date = new Date(),
): Promise<TickResult> {
  const config = notificationConfig();
  const result: TickResult = {
    scanned: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    digests: 0,
  };

  await runDigestPass(now, config, result);

  const candidates: Candidate[] = await db
    .select({ delivery: notificationDelivery, event: notificationEvent })
    .from(notificationDelivery)
    .innerJoin(
      notificationEvent,
      eq(notificationDelivery.eventId, notificationEvent.id),
    )
    .where(
      or(
        and(
          inArray(notificationDelivery.state, ["pending", "failed"]),
          lte(notificationDelivery.nextAttemptAt, now),
        ),
        and(
          eq(notificationDelivery.state, "claimed"),
          lte(notificationDelivery.leaseUntil, now),
        ),
      ),
    )
    .orderBy(
      asc(notificationDelivery.nextAttemptAt),
      asc(notificationDelivery.createdAt),
    )
    .limit(config.batchSize);

  const preferences = await notificationPreferencesByUser([
    ...new Set(candidates.map((candidate) => candidate.delivery.userId)),
  ]);

  for (const candidate of candidates) {
    const preference = preferences.get(candidate.delivery.userId);

    // A digest user's email waits for the digest window; the digest pass above
    // owns it. Telegram and push keep their individual path.
    if (
      candidate.delivery.channel === "email" &&
      preference?.preferences.digestEnabled
    ) {
      continue;
    }

    const delivery = await claimDelivery(
      candidate.delivery.id,
      now,
      randomUUID(),
      config,
    );

    if (!delivery) {
      result.scanned += 1;
      notificationLog("notification.claim-lost", {
        deliveryId: candidate.delivery.id,
      });
      continue;
    }

    result.scanned += 1;
    await processDelivery(delivery, candidate.event, now, config, result);
  }

  return result;
}

/** Exposed for tests and diagnostics: the due predicate in one place. */
export function isDeliveryDue(
  state: NotificationDeliveryState,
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
