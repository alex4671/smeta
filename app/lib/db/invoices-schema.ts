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

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .$onUpdate(() => new Date())
    .notNull();

/**
 * Invoices issued from an estimate.
 *
 * The amount and the seller/buyer snapshot are copied once, at issue time:
 * editing the estimate or the profile afterwards never rewrites a document the
 * customer already received. The number is unique per owner, not per estimate,
 * so one contractor cannot issue two invoices with the same printed number.
 * The document date may repeat: several invoices can be issued on one day.
 *
 * Status is editorial. "issued" is the normal state, "canceled" withdraws the
 * document without deleting its history, and "paid" is reserved for the online
 * payment ticket (17), which may update it later.
 */
export const invoice = sqliteTable(
  "invoice",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** The immutable version the amount was taken from, when one was chosen. */
    revisionId: text("revision_id").references(() => estimateRevision.id, {
      onDelete: "set null",
    }),
    /** Printed number, e.g. "СЧ-2026-0001"; unique within the owner. */
    number: text("number").notNull(),
    /** The document date; the invoice number sequence follows its year. */
    documentDate: timestamp("document_date").notNull(),
    /** Integer kopeck, copied from the estimate or revision total. */
    amountMinor: integer("amount_minor").notNull(),
    /** The payment purpose printed on the invoice. */
    purpose: text("purpose").notNull(),
    /** issued | paid | canceled. */
    status: text("status").default("issued").notNull(),
    /** InvoiceSnapshot: seller requisites and buyer as they were at issue. */
    snapshot: text("snapshot").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("invoice_userId_number_unique").on(table.userId, table.number),
    index("invoice_estimate_created_idx").on(table.estimateId, table.createdAt),
    index("invoice_userId_documentDate_idx").on(
      table.userId,
      table.documentDate,
    ),
  ],
);
