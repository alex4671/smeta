import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { estimate, estimateRevision } from "./estimates-schema";
import { user } from "./schema";

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

/**
 * Acts of performed work issued from one immutable estimate revision.
 *
 * An act is a document, not a live view: the chosen revision, the period, the
 * fact quantities and the amounts are copied once into the JSON snapshot. No
 * act edits the estimate or the revision it points at, and a later estimate
 * edit never rewrites a document the customer already received.
 *
 * The estimate id is nullable so the snapshot survives a hard delete of the
 * live document; the revision is required, because an act without the version
 * it was performed against is not evidence. The printed number is sequential
 * per owner and document year, like the invoice.
 */
export const estimateAct = sqliteTable(
  "estimate_act",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Null after the live estimate is hard-deleted; the snapshot stays. */
    estimateId: text("estimate_id").references(() => estimate.id, {
      onDelete: "set null",
    }),
    /** The immutable version the act was performed against. */
    revisionId: text("revision_id")
      .notNull()
      .references(() => estimateRevision.id, { onDelete: "cascade" }),
    /** Denormalised for display and numbering after a delete. */
    revisionNumber: integer("revision_number").notNull(),
    /** Printed number, e.g. "АКТ-2026-0001"; unique within the owner. */
    number: text("number").notNull(),
    /** The day the act was formed. */
    documentDate: timestamp("document_date").notNull(),
    /** The first day of the reported period, inclusive. */
    periodStart: timestamp("period_start").notNull(),
    /** The last day of the reported period, inclusive. */
    periodEnd: timestamp("period_end").notNull(),
    /** Integer kopeck copied from the snapshot; never recomputed on read. */
    amountMinor: integer("amount_minor").notNull(),
    /** Cumulative completion in basis points, fixed when the act was issued. */
    percentBasisPoints: integer("percent_basis_points").notNull(),
    /** The immutable ActSnapshot as JSON. */
    snapshot: text("snapshot").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("estimate_act_userId_number_unique").on(
      table.userId,
      table.number,
    ),
    index("estimate_act_estimate_created_idx").on(
      table.estimateId,
      table.createdAt,
    ),
    index("estimate_act_revision_idx").on(table.revisionId),
    index("estimate_act_userId_documentDate_idx").on(
      table.userId,
      table.documentDate,
    ),
  ],
);
