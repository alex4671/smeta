import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import type { ProductEventName } from "../analytics/product-event";
import { estimate } from "./estimates-schema";
import { user } from "./schema";

/**
 * The product event stream for the estimate funnel. One row is one step that
 * actually happened on the server: creation, first send, first open, approval,
 * a received payment or an issued act. The dashboard reads these rows instead
 * of reinterpreting mutable status columns, so the path stays explainable.
 *
 * Triggers in migration 0036 write the events from the domain tables, and the
 * same migration backfills existing rows. The unique dedupe key plus
 * `insert or ignore` makes a repeated status write, a retried webhook or a
 * second page open a no-op: the funnel counts one event per subject.
 *
 * Only identifiers and a timestamp are stored. A name, phone, email, address,
 * IP hash and user agent never enter this table; they already live where the
 * product needs them, and analytics does not need a second copy.
 */
export const productEvent = sqliteTable(
  "product_event",
  {
    id: text("id").primaryKey(),
    name: text("name").$type<ProductEventName>().notNull(),
    /** The owner; cascades with the account. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Null after the estimate is hard-deleted; the event itself stays. */
    estimateId: text("estimate_id").references(() => estimate.id, {
      onDelete: "set null",
    }),
    occurredAt: integer("occurred_at", { mode: "timestamp_ms" }).notNull(),
    /** Stable per subject and step, so a repeat cannot create a second row. */
    dedupeKey: text("dedupe_key").notNull(),
  },
  (table) => [
    uniqueIndex("product_event_dedupeKey_unique").on(table.dedupeKey),
    index("product_event_name_occurred_idx").on(table.name, table.occurredAt),
    index("product_event_estimate_name_idx").on(table.estimateId, table.name),
    index("product_event_user_occurred_idx").on(table.userId, table.occurredAt),
    index("product_event_occurred_idx").on(table.occurredAt),
  ],
);
