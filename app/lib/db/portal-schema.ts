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
 * The client portal's conversation: the append-only thread between the
 * contractor and the customer behind one share link. A customer message is
 * written from the public page after the token resolves; an owner reply is
 * written from the editor. Rows are never edited, so the thread is evidence
 * rather than chat state.
 *
 * The request id makes a repeated public POST a no-op: the page renders one
 * random id into its form, and the unique index keeps a double tap from
 * storing the same message twice. Owner replies carry one too, for the same
 * reason, though the authenticated form is much less exposed.
 */
export const portalMessage = sqliteTable(
  "portal_message",
  {
    id: text("id").primaryKey(),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** The owner, so every thread read stays scoped to one account. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** customer | owner; unknown values read as a customer message. */
    author: text("author").notNull(),
    /** The customer's name at the moment of writing; empty for the owner. */
    authorName: text("author_name").default("").notNull(),
    body: text("body").notNull(),
    /** Idempotency key rendered into the form; null on legacy rows. */
    requestId: text("request_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
      .notNull(),
  },
  (table) => [
    index("portal_message_estimate_created_idx").on(
      table.estimateId,
      table.createdAt,
    ),
    uniqueIndex("portal_message_requestId_unique").on(table.requestId),
  ],
);
