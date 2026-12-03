import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { productEvent } from "./analytics-schema";
import { user } from "./schema";

/**
 * Integration tables: API credentials and the outbound webhook outbox.
 *
 * An API key is stored only as a SHA-256 hash. The plaintext key exists once,
 * in the response that created it, and nowhere else; the prefix is kept for
 * display so the owner can tell two keys apart. Revoking sets `revoked_at`
 * and keeps the row, because a delivery or an audit line may still name it.
 *
 * A webhook endpoint owns a signing secret. Unlike an API key, the secret must
 * remain readable by the server that signs each request, so it is stored and
 * never sent to any client after creation. The delivery rows are the journal:
 * one row per endpoint and product event, unique, with the attempt count,
 * the next retry and the last response summary. The payload is a snapshot
 * taken when the event was fanned out, so a later estimate edit cannot change
 * what an already-queued delivery says.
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

export const apiKey = sqliteTable(
  "api_key",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** A human label, e.g. "amoCRM". */
    name: text("name").notNull(),
    /** The visible start of the key; the rest is only in the hash. */
    keyPrefix: text("key_prefix").notNull(),
    /** Lowercase hex SHA-256 of the whole plaintext key. */
    keyHash: text("key_hash").notNull(),
    /** Comma-separated scopes from `API_SCOPES`. */
    scopes: text("scopes").notNull(),
    /** Last time a request authenticated with this key; refreshed lazily. */
    lastUsedAt: timestamp("last_used_at"),
    revokedAt: timestamp("revoked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("api_key_hash_unique").on(table.keyHash),
    index("api_key_userId_createdAt_idx").on(table.userId, table.createdAt),
  ],
);

export const webhookEndpoint = sqliteTable(
  "webhook_endpoint",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    /** The HMAC secret; server-only, never returned by a loader. */
    secret: text("secret").notNull(),
    /** Comma-separated event names, or "*" for every event. */
    events: text("events").notNull(),
    active: integer("active", { mode: "boolean" }).default(true).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("webhook_endpoint_userId_idx").on(table.userId, table.active),
  ],
);

export const webhookDelivery = sqliteTable(
  "webhook_delivery",
  {
    id: text("id").primaryKey(),
    endpointId: text("endpoint_id")
      .notNull()
      .references(() => webhookEndpoint.id, { onDelete: "cascade" }),
    /** Denormalised so the owner's journal is one query. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    productEventId: text("product_event_id")
      .notNull()
      .references(() => productEvent.id, { onDelete: "cascade" }),
    eventName: text("event_name").notNull(),
    /** The immutable JSON body that was queued for this delivery. */
    payload: text("payload").notNull(),
    /**
     * pending | claimed | sent | failed | skipped. `failed` is retried until
     * its attempt budget runs out; the last failure stays failed.
     */
    state: text("state").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at"),
    claimedAt: timestamp("claimed_at"),
    leaseUntil: timestamp("lease_until"),
    claimToken: text("claim_token"),
    /** The receiver's HTTP status; null for a network failure. */
    responseStatus: integer("response_status"),
    /** At most a few hundred characters; never the endpoint URL or secret. */
    responseExcerpt: text("response_excerpt"),
    /** A stable category or error name, safe to log. */
    lastError: text("last_error"),
    deliveredAt: timestamp("delivered_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("webhook_delivery_endpoint_event_unique").on(
      table.endpointId,
      table.productEventId,
    ),
    index("webhook_delivery_due_idx").on(table.state, table.nextAttemptAt),
    index("webhook_delivery_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
    index("webhook_delivery_endpoint_created_idx").on(
      table.endpointId,
      table.createdAt,
    ),
  ],
);

/**
 * The dispatcher's bookmark into `product_event`. One row, id "global":
 * events at or before the bookmark have already been fanned out to the
 * endpoints that were active then. A new endpoint starts from the bookmark,
 * so it never receives history; a crash before the bookmark moves is safe
 * because `webhook_delivery` is unique on endpoint plus event.
 */
export const webhookCursor = sqliteTable("webhook_cursor", {
  id: text("id").primaryKey(),
  lastOccurredAt: timestamp("last_occurred_at").notNull(),
  lastEventId: text("last_event_id").notNull(),
  updatedAt: updatedAt(),
});
