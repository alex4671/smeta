import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * Growth tables: promotional codes, their redemptions and referrals.
 *
 * They live beside the auth and billing schemas for the same reason the
 * billing tables do: `schema.ts` is rewritten wholesale by the auth
 * generator. Amounts are integer minor units and timestamps are epoch
 * milliseconds, matching every other money table.
 */

export type PromoKind = "percent" | "fixed";

/** A discount the checkout can apply to one subscription period. */
export const promoCode = sqliteTable(
  "promo_code",
  {
    id: text("id").primaryKey(),
    /** Stored folded: a payer may type a code in any case. */
    code: text("code").notNull(),
    kind: text("kind").$type<PromoKind>().notNull(),
    /** Percent discount, 1..99. Null for a fixed discount. */
    percentOff: integer("percent_off"),
    /** Fixed discount in minor units. Null for a percent discount. */
    amountOffMinor: integer("amount_off_minor"),
    /** Null means unlimited redemptions inside the other limits. */
    maxUses: integer("max_uses"),
    /** How many times one account may redeem the code. */
    perUserLimit: integer("per_user_limit").default(1).notNull(),
    startsAt: integer("starts_at", { mode: "timestamp_ms" }),
    endsAt: integer("ends_at", { mode: "timestamp_ms" }),
    active: integer("active", { mode: "boolean" }).default(true).notNull(),
    /** Operator note; never rendered to a payer. */
    note: text("note"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("promo_code_code_unique").on(table.code),
    index("promo_code_active_idx").on(table.active),
  ],
);

export type PromoRedemptionStatus = "reserved" | "applied" | "released";

/**
 * Evidence that one payment reserved a code. A reservation is written in the
 * same transaction as the pending payment, so max-uses cannot be exceeded by
 * two concurrent checkouts. It becomes `applied` when the payment succeeds and
 * `released` when the attempt is superseded, declined or abandoned.
 */
export const promoRedemption = sqliteTable(
  "promo_redemption",
  {
    id: text("id").primaryKey(),
    promoId: text("promo_id")
      .notNull()
      .references(() => promoCode.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The pending payment this reservation belongs to. */
    paymentId: text("payment_id").notNull(),
    status: text("status")
      .$type<PromoRedemptionStatus>()
      .default("reserved")
      .notNull(),
    originalAmountMinor: integer("original_amount_minor").notNull(),
    discountMinor: integer("discount_minor").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    appliedAt: integer("applied_at", { mode: "timestamp_ms" }),
    releasedAt: integer("released_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("promo_redemption_payment_unique").on(table.paymentId),
    index("promo_redemption_promo_idx").on(table.promoId),
    index("promo_redemption_user_idx").on(table.userId),
    index("promo_redemption_status_idx").on(table.status),
  ],
);

/** The stable code every account owns; created on first read. */
export const referralCode = sqliteTable(
  "referral_code",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    uniqueIndex("referral_code_user_unique").on(table.userId),
    uniqueIndex("referral_code_code_unique").on(table.code),
  ],
);

export type ReferralStatus = "pending" | "qualified" | "rewarded" | "rejected";

/**
 * One referee per account, recorded at signup and paid out only after the
 * referee's first successful payment. The row keeps the evidence used to
 * refuse a self-referral or a replay: the address and user agent seen at
 * signup, the payment that qualified it and the card that paid.
 */
export const referral = sqliteTable(
  "referral",
  {
    id: text("id").primaryKey(),
    referrerUserId: text("referrer_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    refereeUserId: text("referee_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    status: text("status").$type<ReferralStatus>().default("pending").notNull(),
    signupIp: text("signup_ip"),
    signupUserAgent: text("signup_user_agent"),
    qualifyingPaymentId: text("qualifying_payment_id"),
    qualifyingPaymentMethodId: text("qualifying_payment_method_id"),
    rewardDays: integer("reward_days"),
    rewardedAt: integer("rewarded_at", { mode: "timestamp_ms" }),
    rewardSubscriptionId: text("reward_subscription_id"),
    rejectionReason: text("rejection_reason"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("referral_referee_unique").on(table.refereeUserId),
    index("referral_referrer_idx").on(table.referrerUserId),
    index("referral_status_idx").on(table.status),
  ],
);
