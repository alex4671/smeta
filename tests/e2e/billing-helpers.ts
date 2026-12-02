import { randomUUID } from "node:crypto";

import Database from "better-sqlite3";

import {
  formatInterval,
  formatRub,
  getPlan,
  type Plan,
} from "../../app/lib/billing/plans.server";

/**
 * Raw SQL seeding for the billing e2e suite. The tests never call the payment
 * provider: rows are written directly, the way the session and reset-token
 * tests already seed the auth tables.
 */
const DB_PATH = process.env.DATABASE_URL ?? "./data/app.db";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Prices come from the catalogue, never from a copy in the spec: a pricing
 * change edits `plans.server.ts` and the page and the test follow.
 */
export const proMonthly = getPlan("pro-monthly")!;
export const proAnnual = getPlan("pro-annual")!;
export const businessMonthly = getPlan("business-monthly")!;
export const businessAnnual = getPlan("business-annual")!;

/** The price label the page renders for a plan, e.g. "990 ₽". */
export function formatPlanPrice(plan: Plan): string {
  return formatRub(plan.amountMinor);
}

/** The radio label the page renders for a plan, e.g. "Про — 990 ₽ / 1 месяц". */
export function offerLabel(plan: Plan): string {
  return `${plan.name} — ${formatPlanPrice(plan)} / ${formatInterval(plan)}`;
}

function withDatabase<T>(run: (db: Database.Database) => T): T {
  const db = new Database(DB_PATH);

  try {
    return run(db);
  } finally {
    db.close();
  }
}

function userIdFor(db: Database.Database, email: string): string {
  const row = db.prepare("select id from user where email = ?").get(email) as
    | { id: string }
    | undefined;

  if (!row) throw new Error("Нет пользователя для " + email);

  return row.id;
}

export type SeedSubscriptionOptions = {
  status?:
    | "incomplete"
    | "active"
    | "past_due"
    | "suspended"
    | "rebind_required"
    | "canceled";
  planId?: string;
  amountMinor?: number;
  currency?: string;
  interval?: "month" | "year";
  intervalMonths?: number;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  paymentMethodId?: string | null;
  cardLast4?: string | null;
  cardBrand?: string | null;
  cardExpiryMonth?: number | null;
  cardExpiryYear?: number | null;
  isTest?: boolean;
};

/** Insert one subscription for the user with that email. */
export function seedSubscription(
  email: string,
  options: SeedSubscriptionOptions = {},
): { userId: string; subscriptionId: string } {
  return withDatabase((db) => {
    const userId = userIdFor(db, email);
    const subscriptionId = randomUUID();
    const now = Date.now();
    const start = options.currentPeriodStart ?? new Date(now - 10 * DAY_MS);
    const end = options.currentPeriodEnd ?? new Date(now + 20 * DAY_MS);

    db.prepare(
      `insert into subscription (
        id, user_id, plan_id, status, amount_minor, currency, interval,
        interval_months, current_period_start, current_period_end,
        period_index, cancel_at_period_end, payment_method_id, card_last4,
        card_brand, card_expiry_month, card_expiry_year, consent_id,
        retry_count, next_retry_at, last_failure_reason, renewal_claimed_at,
        is_test, canceled_at, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      subscriptionId,
      userId,
      options.planId ?? "pro-monthly",
      options.status ?? "active",
      options.amountMinor ?? proMonthly.amountMinor,
      options.currency ?? "RUB",
      options.interval ?? "month",
      options.intervalMonths ?? 1,
      start.getTime(),
      end.getTime(),
      0,
      options.cancelAtPeriodEnd ? 1 : 0,
      options.paymentMethodId === undefined
        ? "method-e2e"
        : options.paymentMethodId,
      options.cardLast4 === undefined ? "4242" : options.cardLast4,
      options.cardBrand === undefined ? "Visa" : options.cardBrand,
      options.cardExpiryMonth === undefined ? 12 : options.cardExpiryMonth,
      options.cardExpiryYear === undefined ? 2030 : options.cardExpiryYear,
      null,
      0,
      null,
      null,
      null,
      options.isTest ? 1 : 0,
      null,
      now,
      now,
    );

    return { userId, subscriptionId };
  });
}

export type SeedPaymentOptions = {
  kind?: "initial" | "renewal";
  status?: "pending" | "succeeded" | "canceled" | "failed";
  amountMinor?: number;
  currency?: string;
  providerPaymentId?: string | null;
  confirmationUrl?: string | null;
  isTest?: boolean;
};

/** Insert one payment attempt for a subscription seeded above. */
export function seedPayment(
  userId: string,
  subscriptionId: string,
  options: SeedPaymentOptions = {},
): string {
  return withDatabase((db) => {
    const paymentId = randomUUID();
    const now = Date.now();

    db.prepare(
      `insert into payment (
        id, user_id, subscription_id, kind, period_index, attempt,
        provider_payment_id, idempotency_key, status, amount_minor, currency,
        confirmation_url, is_test, cancellation_party, cancellation_reason,
        failure_reason, receipt_state, created_at, updated_at, settled_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      paymentId,
      userId,
      subscriptionId,
      options.kind ?? "initial",
      0,
      1,
      options.providerPaymentId === undefined
        ? "provider-" + paymentId
        : options.providerPaymentId,
      "checkout:" + paymentId,
      options.status ?? "succeeded",
      options.amountMinor ?? proMonthly.amountMinor,
      options.currency ?? "RUB",
      options.confirmationUrl === undefined
        ? "https://pay.test/" + paymentId
        : options.confirmationUrl,
      options.isTest ? 1 : 0,
      null,
      null,
      null,
      "none",
      now,
      now,
      options.status === "pending" ? null : now,
    );

    return paymentId;
  });
}
