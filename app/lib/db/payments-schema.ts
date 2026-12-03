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
 * Estimate money tables. They are deliberately separate from the subscription
 * billing tables in billing-schema.ts: the payer here is the contractor's
 * customer, not the contractor, and an estimate payment never touches an
 * entitlement.
 *
 * "Overdue" and "paid" are never stored: the schedule module derives them from
 * the due date and the settled payments. A payment carries the columns ticket
 * 17 needs for an online charge — method, status, provider reference and
 * receipt link — so a webhook can write the same row a manual entry does.
 */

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
 * One planned amount in an estimate's payment schedule: an advance, a stage or
 * the final remainder. The stored status is editorial only (planned or
 * canceled); whether a row is paid, partial or overdue is derived.
 */
export const estimatePaymentMilestone = sqliteTable(
  "estimate_payment_milestone",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** advance | stage | final. */
    kind: text("kind").default("stage").notNull(),
    /** Integer kopeck; the schedule may not add up to the estimate total. */
    amountMinor: integer("amount_minor").default(0).notNull(),
    /** The day the payment is expected; overdue is derived from it. */
    dueDate: timestamp("due_date").notNull(),
    /** planned | canceled. Paid and overdue are derived, never stored. */
    status: text("status").default("planned").notNull(),
    position: integer("position").default(0).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("estimate_payment_milestone_estimate_due_idx").on(
      table.estimateId,
      table.dueDate,
      table.position,
    ),
    index("estimate_payment_milestone_userId_idx").on(table.userId),
  ],
);

/**
 * One actual receipt on an estimate. A manual payment is written with
 * method transfer/cash/other and status succeeded in one transaction. Ticket
 * 17 writes the online case with method "online", a provider reference and a
 * receipt URL; the partial unique index makes a repeated webhook idempotent
 * instead of creating a second payment.
 */
export const estimatePayment = sqliteTable(
  "estimate_payment",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** Integer kopeck, always positive. */
    amountMinor: integer("amount_minor").default(0).notNull(),
    /** The day the money arrived; the payment list is ordered by it. */
    paidAt: timestamp("paid_at").notNull(),
    /** online | transfer | cash | other. */
    method: text("method").default("other").notNull(),
    /** succeeded | pending | failed | refunded; only succeeded is received. */
    status: text("status").default("succeeded").notNull(),
    /** Provider name for an online charge (ticket 17), e.g. "yookassa". */
    provider: text("provider"),
    /** The provider's own payment id, unique with the provider when present. */
    providerPaymentId: text("provider_payment_id"),
    /** The provider's receipt page, when one exists. */
    receiptUrl: text("receipt_url"),
    comment: text("comment").default("").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("estimate_payment_estimate_paidAt_idx").on(
      table.estimateId,
      table.paidAt,
    ),
    index("estimate_payment_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
    ),
    // A repeated provider webhook hits this index and is acknowledged, never
    // duplicated. Manual rows have no provider id and are not covered.
    uniqueIndex("estimate_payment_provider_unique")
      .on(table.provider, table.providerPaymentId)
      .where(sql`${table.providerPaymentId} is not null`),
  ],
);
