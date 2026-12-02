process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let schema: typeof import("../../app/lib/db/schema");
let applyProviderPayment: (typeof import("../../app/lib/billing/activation.server"))["applyProviderPayment"];

import type { ProviderPayment } from "../../app/lib/billing/gateway.server";

const userId = "user-1";

function providerPayment(): ProviderPayment {
  return {
    id: "provider-payment-1",
    status: "succeeded",
    paid: true,
    test: false,
    amount: { value: "490.00", currency: "RUB" },
    confirmationUrl: null,
    paymentMethod: {
      id: "method-late",
      saved: true,
      card: {
        last4: "4242",
        brand: "Visa",
        expiryMonth: 12,
        expiryYear: 2030,
      },
    },
    cancellation: null,
    createdAt: null,
  };
}

async function seedStoppedCheckout(
  status: "canceled" | "suspended" | "rebind_required",
) {
  const now = new Date();
  const subscriptionId = randomUUID();
  const paymentId = randomUUID();

  await db.insert(billingSchema.subscription).values({
    id: subscriptionId,
    userId,
    planId: "pro-monthly",
    status,
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    periodIndex: 0,
    cancelAtPeriodEnd: true,
    retryCount: 0,
    isTest: false,
    canceledAt: now,
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(billingSchema.payment).values({
    id: paymentId,
    userId,
    subscriptionId,
    kind: "initial",
    periodIndex: 0,
    attempt: 1,
    providerPaymentId: "provider-payment-1",
    idempotencyKey: "checkout:" + paymentId,
    status: "pending",
    amountMinor: 49_000,
    currency: "RUB",
    confirmationUrl: "https://pay.test/checkout",
    isTest: false,
    receiptState: "none",
    createdAt: now,
    updatedAt: now,
    settledAt: null,
  });

  return { subscriptionId, paymentId };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  applyProviderPayment = (
    await import("../../app/lib/billing/activation.server")
  ).applyProviderPayment;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;

  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(schema.user);

  await db.insert(schema.user).values({
    id: userId,
    name: "Ada",
    email: "ada@example.com",
    emailVerified: false,
  });
});

describe("initial payment after the subscription stopped", () => {
  for (const status of ["canceled", "suspended", "rebind_required"] as const) {
    it(
      "records a settled " + status + " payment without reviving the row",
      async () => {
        const { subscriptionId, paymentId } = await seedStoppedCheckout(status);

        const outcome = await applyProviderPayment(
          paymentId,
          providerPayment(),
        );

        expect(outcome).toEqual({ status: "stale", paymentId });

        const [subscriptionRow] = await db
          .select()
          .from(billingSchema.subscription)
          .where(eq(billingSchema.subscription.id, subscriptionId));

        expect(subscriptionRow).toMatchObject({
          status,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          paymentMethodId: null,
          cancelAtPeriodEnd: true,
        });

        const [paymentRow] = await db
          .select()
          .from(billingSchema.payment)
          .where(eq(billingSchema.payment.id, paymentId));

        expect(paymentRow.status).toBe("succeeded");
        expect(paymentRow.settledAt).toBeInstanceOf(Date);
      },
    );
  }
});
