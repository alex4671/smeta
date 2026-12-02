import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import type {
  NotificationChannel,
  NotificationDeliveryState,
  NotificationEventType,
} from "../notifications/types";
import { user } from "./schema";

/**
 * Product notification tables. They live beside the auth-owned schema.ts for
 * the same reason billing does: the auth generator rewrites that file.
 *
 * The outbox is deliberately separate from `billing_event`. Billing mail keeps
 * its own claim marker and its own guarantees; product notifications need a
 * lease, an attempt count, a retry time and per-channel rows, and they must
 * never share a uniqueness namespace with a payment webhook.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull();

/**
 * One product event. Unique on type plus object, which is the idempotency
 * key: emitting the same event for the same object twice writes nothing the
 * second time, so a retried route or a duplicate webhook cannot notify twice.
 */
export const notificationEvent = sqliteTable(
  "notification_event",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    eventType: text("event_type").$type<NotificationEventType>().notNull(),
    /** The object the event is about; callers make it unique per event. */
    objectId: text("object_id").notNull(),
    /** JSON payload consumed by the template registry at send time. */
    payload: text("payload").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("notification_event_type_object_unique").on(
      table.eventType,
      table.objectId,
    ),
    index("notification_event_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);

/**
 * One delivery of one event over one channel. Unique on event plus channel,
 * so the outbox can never create a second email for the same event.
 *
 * `claimedAt` and `leaseUntil` are the lease: a tick owns the row only until
 * the lease ends. If the process dies mid-send the row becomes due again, but
 * the provider idempotency key (the delivery id) keeps the retry from sending
 * a second message. `attempts` counts claims, not successful sends.
 */
export const notificationDelivery = sqliteTable(
  "notification_delivery",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => notificationEvent.id, { onDelete: "cascade" }),
    /** Denormalised for the per-user rate limit and the digest query. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    channel: text("channel").$type<NotificationChannel>().notNull(),
    state: text("state")
      .$type<NotificationDeliveryState>()
      .default("pending")
      .notNull(),
    attempts: integer("attempts").default(0).notNull(),
    /** When a pending or failed delivery becomes due again. */
    nextAttemptAt: timestamp("next_attempt_at"),
    claimedAt: timestamp("claimed_at"),
    leaseUntil: timestamp("lease_until"),
    /** Identifies the tick that owns the row while it is claimed. */
    claimToken: text("claim_token"),
    /** A stable, non-secret reason or error summary; never a provider body. */
    lastError: text("last_error"),
    /** Set when the delivery was included in one digest email. */
    digestId: text("digest_id"),
    sentAt: timestamp("sent_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("notification_delivery_event_channel_unique").on(
      table.eventId,
      table.channel,
    ),
    index("notification_delivery_due_idx").on(table.state, table.nextAttemptAt),
    index("notification_delivery_user_channel_created_idx").on(
      table.userId,
      table.channel,
      table.createdAt,
    ),
  ],
);

/**
 * One preference row per user. A missing row means the defaults: email on,
 * Telegram and push off, digest off. The row is created on the first save or
 * the first non-default emit, so an untouched account writes nothing.
 */
export const notificationPreference = sqliteTable(
  "notification_preference",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    emailEnabled: integer("email_enabled", { mode: "boolean" })
      .default(true)
      .notNull(),
    telegramEnabled: integer("telegram_enabled", { mode: "boolean" })
      .default(false)
      .notNull(),
    pushEnabled: integer("push_enabled", { mode: "boolean" })
      .default(false)
      .notNull(),
    digestEnabled: integer("digest_enabled", { mode: "boolean" })
      .default(false)
      .notNull(),
    /** The last digest this user received; the window guard. */
    digestLastSentAt: timestamp("digest_last_sent_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("notification_preference_userId_unique").on(table.userId),
    index("notification_preference_digest_idx").on(
      table.digestEnabled,
      table.emailEnabled,
    ),
  ],
);
