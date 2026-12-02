process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const DAY_MS = 24 * 60 * 60 * 1000;

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let schema: typeof import("../../app/lib/db/schema");
let applyProviderPayment: (typeof import("../../app/lib/billing/activation.server"))["applyProviderPayment"];
let hasProAccess: (typeof import("../../app/lib/billing/entitlement.server"))["hasProAccess"];
let getBillingState: (typeof import("../../app/lib/billing/subscription.server"))["getBillingState"];
let getPaymentForUser: (typeof import("../../app/lib/billing/subscription.server"))["getPaymentForUser"];
let settleSubscriptions: (typeof import("../../app/lib/billing/subscription.server"))["settleSubscriptions"];
let cancelNowWithRefund: (typeof import("../../app/lib/billing/refunds.server"))["cancelNowWithRefund"];

import type { ProviderPayment } from "../../app/lib/billing/gateway.server";

const userId = "user-1";
const otherUserId = "user-2";

function providerPayment(
  overrides: Partial<ProviderPayment> = {},
): ProviderPayment {
  return {
    id: "provider-payment-1",
    status: "succeeded",
    paid: true,
    test: false,
    amount: { value: "490.00", currency: "RUB" },
    confirmationUrl: null,
    paymentMethod: {
      id: "method-1",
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
    ...overrides,
  };
}

async function seedUser(id: string, email?: string) {
  await db.insert(schema.user).values({
    id,
    name: id,
    email: email ?? id + "@example.com",
    emailVerified: false,
  });
}

async function seedCheckout({
  id = userId,
  kind = "initial" as const,
  amountMinor = 49_000,
  status = "incomplete" as const,
} = {}) {
  const now = new Date();
  const subscriptionId = randomUUID();
  const paymentId = randomUUID();

  await db.insert(billingSchema.subscription).values({
    id: subscriptionId,
    userId: id,
    planId: "pro-monthly",
    status,
    amountMinor,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    retryCount: 0,
    isTest: false,
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(billingSchema.payment).values({
    id: paymentId,
    userId: id,
    subscriptionId,
    kind,
    periodIndex: 0,
    attempt: 1,
    providerPaymentId: "provider-payment-1",
    idempotencyKey: "checkout:" + paymentId,
    status: "pending",
    amountMinor,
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

async function subscriptionRow(id = userId) {
  const [row] = await db
    .select()
    .from(billingSchema.subscription)
    .where(eq(billingSchema.subscription.userId, id));

  return row;
}

async function paymentRow(paymentId: string) {
  const [row] = await db
    .select()
    .from(billingSchema.payment)
    .where(eq(billingSchema.payment.id, paymentId));

  return row;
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
  hasProAccess = (await import("../../app/lib/billing/entitlement.server"))
    .hasProAccess;
  const subscriptionModule =
    await import("../../app/lib/billing/subscription.server");
  getBillingState = subscriptionModule.getBillingState;
  getPaymentForUser = subscriptionModule.getPaymentForUser;
  settleSubscriptions = subscriptionModule.settleSubscriptions;
  cancelNowWithRefund = (await import("../../app/lib/billing/refunds.server"))
    .cancelNowWithRefund;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  delete process.env.BILLING_DUNNING_DAYS;
  delete process.env.BILLING_ENTITLEMENT_GRACE_MINUTES;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser(userId);
  await seedUser(otherUserId);
});

describe("initial activation", () => {
  it("activates once and stores the period, plan and masked card", async () => {
    const { paymentId } = await seedCheckout();

    const outcome = await applyProviderPayment(paymentId, providerPayment());

    expect(outcome.status).toBe("active");

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("active");
    expect(subscription.currentPeriodStart).toBeInstanceOf(Date);
    expect(subscription.currentPeriodEnd).toBeInstanceOf(Date);
    expect(subscription.currentPeriodEnd!.getTime()).toBeGreaterThan(
      subscription.currentPeriodStart!.getTime(),
    );
    expect(subscription.cardLast4).toBe("4242");
    expect(subscription.cardBrand).toBe("Visa");
    expect(subscription.paymentMethodId).toBe("method-1");
    expect(subscription.periodIndex).toBe(0);

    const payment = await paymentRow(paymentId);
    expect(payment.status).toBe("succeeded");
    expect(payment.settledAt).toBeInstanceOf(Date);

    await expect(hasProAccess(userId)).resolves.toBe(true);
  });

  it("marks a declined attempt failed so a fresh checkout can replace it", async () => {
    const { paymentId } = await seedCheckout();

    const outcome = await applyProviderPayment(
      paymentId,
      providerPayment({
        status: "pending",
        paid: false,
        confirmationUrl: "https://pay.test/declined",
        paymentMethod: {
          id: "method-declined",
          saved: false,
          status: "inactive",
          card: {
            last4: "4527",
            brand: "Mastercard",
            expiryMonth: 12,
            expiryYear: 2030,
          },
        },
        authorizationAttempted: true,
      }),
    );

    expect(outcome).toEqual({
      status: "failed",
      paymentId,
      reason: "provider_abandoned",
    });

    const payment = await paymentRow(paymentId);
    expect(payment).toMatchObject({
      status: "failed",
      failureReason: "provider_abandoned",
    });
    expect((await subscriptionRow())?.status).toBe("incomplete");
    await expect(hasProAccess(userId)).resolves.toBe(false);
  });

  it("keeps a 3-D Secure challenge pending, not abandoned", async () => {
    const { paymentId } = await seedCheckout();

    const outcome = await applyProviderPayment(
      paymentId,
      providerPayment({
        status: "pending",
        paid: false,
        confirmationUrl: "https://pay.test/3ds",
        paymentMethod: {
          id: "method-3ds",
          saved: false,
          status: "inactive",
          card: {
            last4: "4477",
            brand: "Mastercard",
            expiryMonth: 12,
            expiryYear: 2030,
          },
        },
        authorizationAttempted: true,
        threeDSecureChallengePending: true,
      }),
    );

    expect(outcome).toEqual({ status: "pending", paymentId });
    expect((await paymentRow(paymentId))?.status).toBe("pending");
  });

  it("does not extend the period when the return page is reloaded", async () => {
    const { paymentId } = await seedCheckout();

    const first = await applyProviderPayment(paymentId, providerPayment());
    const firstSubscription = await subscriptionRow();
    const second = await applyProviderPayment(paymentId, providerPayment());
    const secondSubscription = await subscriptionRow();

    expect(first.status).toBe("active");
    expect(second.status).toBe("active");
    expect(secondSubscription.currentPeriodEnd).toEqual(
      firstSubscription.currentPeriodEnd,
    );

    const rows = await db.select().from(billingSchema.subscription);
    expect(rows).toHaveLength(1);

    const payments = await db.select().from(billingSchema.payment);
    expect(payments).toHaveLength(1);
  });

  it("leaves the subscription incomplete when the method was not saved", async () => {
    const { paymentId } = await seedCheckout();

    const outcome = await applyProviderPayment(
      paymentId,
      providerPayment({
        paymentMethod: { id: null, saved: false, card: null },
      }),
    );

    expect(outcome.status).toBe("card_not_saved");

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("incomplete");
    expect(subscription.currentPeriodEnd).toBeNull();

    const payment = await paymentRow(paymentId);
    expect(payment.status).toBe("succeeded");

    await expect(hasProAccess(userId)).resolves.toBe(false);
  });

  it("records a test payment, flagged, without granting access", async () => {
    const { paymentId } = await seedCheckout();

    const outcome = await applyProviderPayment(
      paymentId,
      providerPayment({ test: true }),
    );

    expect(outcome.status).toBe("test_payment");

    const payment = await paymentRow(paymentId);
    expect(payment.isTest).toBe(true);
    expect(payment.status).toBe("succeeded");

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("incomplete");

    await expect(hasProAccess(userId)).resolves.toBe(false);

    // Applying the same test charge again stays a test payment while the
    // demo switch is off: there is no activation to replay.
    const again = await applyProviderPayment(
      paymentId,
      providerPayment({ test: true }),
    );

    expect(again.status).toBe("test_payment");
    await expect(hasProAccess(userId)).resolves.toBe(false);
  });

  it("treats a test payment as real when the operator opts in", async () => {
    process.env.BILLING_ALLOW_TEST_PAYMENTS = "true";

    try {
      const { paymentId } = await seedCheckout();

      const outcome = await applyProviderPayment(
        paymentId,
        providerPayment({ test: true }),
      );

      expect(outcome.status).toBe("active");

      const subscription = await subscriptionRow();
      expect(subscription.status).toBe("active");
      expect(subscription.isTest).toBe(true);

      const payment = await paymentRow(paymentId);
      expect(payment.isTest).toBe(true);
      expect(payment.status).toBe("succeeded");

      await expect(hasProAccess(userId)).resolves.toBe(true);
    } finally {
      delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
    }
  });

  it("refuses an amount that does not match the stored payment", async () => {
    const { paymentId } = await seedCheckout();

    const outcome = await applyProviderPayment(
      paymentId,
      providerPayment({ amount: { value: "1.00", currency: "RUB" } }),
    );

    expect(outcome).toEqual({
      status: "failed",
      paymentId,
      reason: "amount_mismatch",
    });

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("incomplete");
  });

  it("reports a provider cancellation without activating", async () => {
    const { paymentId } = await seedCheckout();

    const outcome = await applyProviderPayment(
      paymentId,
      providerPayment({
        status: "canceled",
        paid: false,
        cancellation: { party: "yoo_money", reason: "payment_canceled" },
      }),
    );

    expect(outcome.status).toBe("failed");
    const payment = await paymentRow(paymentId);
    expect(payment.status).toBe("canceled");
    expect(payment.cancellationReason).toBe("payment_canceled");
  });
});

describe("payment ownership", () => {
  it("does not return someone else's payment", async () => {
    const { paymentId } = await seedCheckout();

    await expect(getPaymentForUser(paymentId, userId)).resolves.not.toBeNull();
    await expect(getPaymentForUser(paymentId, otherUserId)).resolves.toBeNull();
  });
});

/** An active subscription with a renewal charge the provider has not answered. */
async function seedRenewalInFlight() {
  const now = new Date();
  const periodStart = new Date(now.getTime() - 10 * DAY_MS);
  const periodEnd = new Date(now.getTime() + 5 * DAY_MS);
  const subscriptionId = randomUUID();
  const paymentId = randomUUID();

  await db.insert(billingSchema.subscription).values({
    id: subscriptionId,
    userId,
    planId: "pro-monthly",
    status: "active",
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    retryCount: 0,
    isTest: false,
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(billingSchema.payment).values({
    id: paymentId,
    userId,
    subscriptionId,
    kind: "renewal",
    periodIndex: 1,
    attempt: 1,
    providerPaymentId: null,
    idempotencyKey: "renewal:" + subscriptionId + ":1",
    status: "pending",
    amountMinor: 49_000,
    currency: "RUB",
    confirmationUrl: null,
    isTest: false,
    receiptState: "none",
    createdAt: now,
    updatedAt: now,
    settledAt: null,
  });

  return { paymentId, periodEnd };
}

describe("late renewal after the payer stops", () => {
  it("settles the charge without reactivating the canceled subscription", async () => {
    const { paymentId, periodEnd } = await seedRenewalInFlight();

    const canceled = await cancelNowWithRefund(userId, "account");

    expect(canceled.status).toBe("canceled");

    const stopped = await subscriptionRow();

    expect(stopped.status).toBe("canceled");
    expect(stopped.paymentMethodId).toBeNull();

    // The renewal response arrives after the cancellation, with a method the
    // provider would happily let us store again.
    const outcome = await applyProviderPayment(
      paymentId,
      providerPayment({
        id: "provider-renewal-late",
        paymentMethod: {
          id: "method-restored",
          saved: true,
          card: {
            last4: "9999",
            brand: "Mastercard",
            expiryMonth: 1,
            expiryYear: 2031,
          },
        },
      }),
    );

    expect(outcome).toEqual({ status: "stale", paymentId });

    const after = await subscriptionRow();

    expect(after.status).toBe("canceled");
    expect(after.cancelAtPeriodEnd).toBe(false);
    expect(after.paymentMethodId).toBeNull();
    expect(after.cardLast4).toBeNull();
    expect(after.cardBrand).toBeNull();
    expect(after.cardExpiryMonth).toBeNull();
    expect(after.cardExpiryYear).toBeNull();
    expect(after.canceledAt).toEqual(stopped.canceledAt);
    expect(after.periodIndex).toBe(0);
    expect(after.currentPeriodStart).toEqual(stopped.currentPeriodStart);
    expect(after.currentPeriodEnd).toEqual(periodEnd);

    await expect(hasProAccess(userId)).resolves.toBe(false);

    const settledPayment = await paymentRow(paymentId);

    expect(settledPayment.status).toBe("succeeded");
    expect(settledPayment.providerPaymentId).toBe("provider-renewal-late");
  });
});

async function seedEntitlementSubscription(values: {
  status: "active" | "past_due" | "canceled" | "suspended";
  currentPeriodEnd: Date;
  cancelAtPeriodEnd?: boolean;
  isTest?: boolean;
}) {
  const now = new Date();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: values.status,
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(
      values.currentPeriodEnd.getTime() - 30 * DAY_MS,
    ),
    currentPeriodEnd: values.currentPeriodEnd,
    periodIndex: 0,
    cancelAtPeriodEnd: values.cancelAtPeriodEnd ?? false,
    retryCount: 0,
    isTest: values.isTest ?? false,
    createdAt: now,
    updatedAt: now,
  });
}

describe("entitlement", () => {
  it("grants access while an active period runs", async () => {
    await seedEntitlementSubscription({
      status: "active",
      currentPeriodEnd: new Date(Date.now() + DAY_MS),
    });

    await expect(hasProAccess(userId)).resolves.toBe(true);
  });

  it("keeps access through the grace window after the period ends", async () => {
    const end = new Date(Date.now() - 60_000);

    await seedEntitlementSubscription({
      status: "active",
      currentPeriodEnd: end,
    });

    await expect(
      hasProAccess(userId, new Date(end.getTime() + 60_000)),
    ).resolves.toBe(true);
    await expect(
      hasProAccess(userId, new Date(end.getTime() + 31 * 60_000)),
    ).resolves.toBe(false);
  });

  it("does not give the grace to a subscription that is already cancelling", async () => {
    const end = new Date(Date.now() - 60_000);

    await seedEntitlementSubscription({
      status: "active",
      currentPeriodEnd: end,
      cancelAtPeriodEnd: true,
    });

    await expect(
      hasProAccess(userId, new Date(end.getTime() + 60_000)),
    ).resolves.toBe(false);
  });

  it("honours a zero grace configuration", async () => {
    process.env.BILLING_ENTITLEMENT_GRACE_MINUTES = "0";

    await seedEntitlementSubscription({
      status: "active",
      currentPeriodEnd: new Date(Date.now() - 1_000),
    });

    await expect(hasProAccess(userId)).resolves.toBe(false);
  });

  it("grants access during the dunning window", async () => {
    await seedEntitlementSubscription({
      status: "past_due",
      currentPeriodEnd: new Date(Date.now() - 2 * DAY_MS),
    });

    await expect(hasProAccess(userId)).resolves.toBe(true);
  });

  it("refuses access after the dunning window", async () => {
    await seedEntitlementSubscription({
      status: "past_due",
      currentPeriodEnd: new Date(Date.now() - 30 * DAY_MS),
    });

    await expect(hasProAccess(userId)).resolves.toBe(false);
  });

  it("never grants access to a test-mode subscription", async () => {
    await seedEntitlementSubscription({
      status: "active",
      currentPeriodEnd: new Date(Date.now() + DAY_MS),
      isTest: true,
    });

    await expect(hasProAccess(userId)).resolves.toBe(false);
    await expect(
      getBillingState(userId, new Date(Date.now() + 60 * 1000)),
    ).resolves.toMatchObject({ isTest: true, hasProAccess: false });
  });

  it("grants access to a test-mode subscription when the operator opts in", async () => {
    process.env.BILLING_ALLOW_TEST_PAYMENTS = "true";

    try {
      await seedEntitlementSubscription({
        status: "active",
        currentPeriodEnd: new Date(Date.now() + DAY_MS),
        isTest: true,
      });

      await expect(hasProAccess(userId)).resolves.toBe(true);
      await expect(getBillingState(userId)).resolves.toMatchObject({
        isTest: true,
        hasProAccess: true,
      });
    } finally {
      delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
    }
  });

  it("settles a cancelled-at-period-end subscription when the period ends", async () => {
    await seedEntitlementSubscription({
      status: "active",
      currentPeriodEnd: new Date(Date.now() - 1000),
      cancelAtPeriodEnd: true,
    });

    await expect(settleSubscriptions()).resolves.toBe(1);

    const row = await subscriptionRow();
    expect(row.status).toBe("canceled");
  });

  it("returns a serialisable page state with the next charge and card", async () => {
    const end = new Date(Date.now() + 10 * DAY_MS);
    const now = new Date();

    await db.insert(billingSchema.subscription).values({
      id: randomUUID(),
      userId,
      planId: "pro-monthly",
      status: "active",
      amountMinor: 49_000,
      currency: "RUB",
      interval: "month",
      intervalMonths: 1,
      currentPeriodStart: now,
      currentPeriodEnd: end,
      periodIndex: 0,
      cancelAtPeriodEnd: false,
      paymentMethodId: "method-1",
      cardLast4: "4242",
      cardBrand: "Visa",
      cardExpiryMonth: 12,
      cardExpiryYear: 2030,
      retryCount: 0,
      isTest: false,
      createdAt: now,
      updatedAt: now,
    });

    const state = await getBillingState(userId);

    expect(state.status).toBe("active");
    expect(state.nextChargeAt).toBe(end.toISOString());
    expect(state.card?.last4).toBe("4242");
    expect(state.hasProAccess).toBe(true);
    expect(state.plan).toMatchObject({
      id: "pro-monthly",
      priceLabel: "490 ₽",
      intervalLabel: "1 месяц",
    });
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});
