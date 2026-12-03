import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { estimate } from "./estimates-schema";
import { user } from "./schema";

/**
 * Sales follow-up events. A row records one owner action on one estimate:
 * either the owner confirmed that the prepared message was sent, or they asked
 * not to be reminded about it. The message text is kept as evidence of what
 * was sent, and the request id makes a double submit a no-op.
 *
 * Eligibility, cooldowns and the reminder budget are derived from these rows
 * plus the estimate, its views and its payments; nothing is stored as a
 * "should remind" flag.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

export const salesFollowUp = sqliteTable(
  "sales_followup",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** sent | dismissed. */
    kind: text("kind").notNull(),
    /** whatsapp | telegram | copy | none; the owner's chosen channel. */
    channel: text("channel").default("none").notNull(),
    /** The exact text the owner confirmed; bounded by the route. */
    message: text("message").default("").notNull(),
    /** template | ai; where the wording came from. */
    source: text("source").default("template").notNull(),
    /** A client-rendered id that makes a retried POST idempotent. */
    requestId: text("request_id").notNull(),
    createdAt: timestamp("created_at")
      .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
      .notNull(),
  },
  (table) => [
    uniqueIndex("sales_followup_requestId_unique").on(table.requestId),
    index("sales_followup_estimate_created_idx").on(
      table.estimateId,
      table.createdAt,
    ),
    index("sales_followup_userId_created_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);
