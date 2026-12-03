import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { user } from "./schema";

export type SubscriptionStatus =
  | "incomplete"
  | "active"
  | "past_due"
  | "suspended"
  | "rebind_required"
  | "canceled";

export type PaymentKind = "initial" | "renewal";
export type PaymentStatus = "pending" | "succeeded" | "canceled" | "failed";
export type ReceiptState = "none" | "pending" | "sent" | "failed";
export type ConsentKind = "autopayment" | "personal-data";

/**
 * The phase a billing event row reached. Webhook notifications move
 * `received` -> `processed`; mail notices are `claimed` before the send and
 * then `sent` or `failed`. `skipped` is the mail phase for a send that never
 * claimed a row, so it is never stored: an unconfigured mailbox or a missing
 * recipient writes nothing at all.
 */
export type BillingEventState =
  | "received"
  | "processed"
  | "claimed"
  | "sent"
  | "skipped"
  | "failed";

/**
 * Billing tables. They live beside the auth-owned schema rather than inside
 * it: `app/lib/db/schema.ts` is rewritten wholesale by the auth code
 * generator, which would silently delete them.
 *
 * Amounts are integer minor units and timestamps are epoch milliseconds,
 * matching the auth tables. Names and columns follow the billing brief; the
 * nullable columns describe a subscription before its first payment.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull();

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull();

export const subscription = sqliteTable(
  "subscription",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    planId: text("plan_id").notNull(),
    status: text("status").$type<SubscriptionStatus>().notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    interval: text("interval").$type<"month" | "year">().notNull(),
    intervalMonths: integer("interval_months").notNull(),
    currentPeriodStart: timestamp("current_period_start"),
    currentPeriodEnd: timestamp("current_period_end"),
    periodIndex: integer("period_index").default(0).notNull(),
    cancelAtPeriodEnd: integer("cancel_at_period_end", { mode: "boolean" })
      .default(false)
      .notNull(),
    paymentMethodId: text("payment_method_id"),
    cardLast4: text("card_last4"),
    cardBrand: text("card_brand"),
    cardExpiryMonth: integer("card_expiry_month"),
    cardExpiryYear: integer("card_expiry_year"),
    consentId: text("consent_id"),
    /**
     * The plan the payer chose for the period after this one. Null means the
     * current plan renews. The column is additive: a row written before it
     * existed simply has no scheduled change.
     */
    pendingPlanId: text("pending_plan_id"),
    retryCount: integer("retry_count").default(0).notNull(),
    nextRetryAt: timestamp("next_retry_at"),
    lastFailureReason: text("last_failure_reason"),
    renewalClaimedAt: timestamp("renewal_claimed_at"),
    isTest: integer("is_test", { mode: "boolean" }).default(false).notNull(),
    canceledAt: timestamp("canceled_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("subscription_userId_unique").on(table.userId),
    index("subscription_status_idx").on(table.status),
  ],
);

export const payment = sqliteTable(
  "payment",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    subscriptionId: text("subscription_id")
      .notNull()
      .references(() => subscription.id, { onDelete: "cascade" }),
    kind: text("kind").$type<PaymentKind>().notNull(),
    periodIndex: integer("period_index").default(0).notNull(),
    attempt: integer("attempt").default(1).notNull(),
    providerPaymentId: text("provider_payment_id"),
    /**
     * The catalogue plan this attempt was created for. Amounts can be
     * discounted by a promo, so activation cannot always resolve the plan
     * from the frozen amount; the identifier is the authoritative hint.
     * Null on rows written before the column existed: they fall back to
     * `planForAmount`, which keeps every legacy amount resolvable.
     */
    planId: text("plan_id"),
    /** The promo reservation this attempt carries, if any. */
    promoCodeId: text("promo_code_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").$type<PaymentStatus>().default("pending").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    confirmationUrl: text("confirmation_url"),
    isTest: integer("is_test", { mode: "boolean" }).default(false).notNull(),
    cancellationParty: text("cancellation_party"),
    cancellationReason: text("cancellation_reason"),
    failureReason: text("failure_reason"),
    receiptState: text("receipt_state")
      .$type<ReceiptState>()
      .default("none")
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    settledAt: timestamp("settled_at"),
  },
  (table) => [
    uniqueIndex("payment_providerPaymentId_unique").on(table.providerPaymentId),
    uniqueIndex("payment_idempotencyKey_unique").on(table.idempotencyKey),
    index("payment_userId_idx").on(table.userId),
    index("payment_subscriptionId_idx").on(table.subscriptionId),
    index("payment_status_idx").on(table.status),
  ],
);

export const billingEvent = sqliteTable(
  "billing_event",
  {
    id: text("id").primaryKey(),
    eventType: text("event_type").notNull(),
    objectId: text("object_id").notNull(),
    payload: text("payload").notNull(),
    receivedAt: timestamp("received_at")
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    processedAt: timestamp("processed_at"),
    state: text("state").$type<BillingEventState>(),
  },
  (table) => [
    uniqueIndex("billing_event_type_object_unique").on(
      table.eventType,
      table.objectId,
    ),
  ],
);

export const consent = sqliteTable(
  "consent",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    subscriptionId: text("subscription_id").references(() => subscription.id, {
      onDelete: "set null",
    }),
    kind: text("kind").$type<ConsentKind>().notNull(),
    documentVersion: text("document_version").notNull(),
    wordingHash: text("wording_hash").notNull(),
    amountMinor: integer("amount_minor"),
    currency: text("currency"),
    period: text("period"),
    acceptedAt: timestamp("accepted_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    revokedAt: timestamp("revoked_at"),
    revocationChannel: text("revocation_channel"),
  },
  (table) => [
    index("consent_userId_idx").on(table.userId),
    index("consent_subscriptionId_idx").on(table.subscriptionId),
  ],
);

export const refund = sqliteTable(
  "refund",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    subscriptionId: text("subscription_id")
      .notNull()
      .references(() => subscription.id, { onDelete: "cascade" }),
    paymentId: text("payment_id")
      .notNull()
      .references(() => payment.id, { onDelete: "cascade" }),
    providerRefundId: text("provider_refund_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").$type<PaymentStatus>().default("pending").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    reason: text("reason"),
    receiptState: text("receipt_state")
      .$type<ReceiptState>()
      .default("none")
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    completedAt: timestamp("completed_at"),
  },
  (table) => [
    uniqueIndex("refund_providerRefundId_unique").on(table.providerRefundId),
    uniqueIndex("refund_idempotencyKey_unique").on(table.idempotencyKey),
    uniqueIndex("refund_paymentId_unique").on(table.paymentId),
    index("refund_userId_idx").on(table.userId),
    index("refund_subscriptionId_idx").on(table.subscriptionId),
  ],
);
