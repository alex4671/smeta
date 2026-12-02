process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { desc } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  createRenewalPayment: vi.fn<() => Promise<unknown>>(),
  getPayment: vi.fn<() => Promise<unknown>>(),
  createRefund: vi.fn<() => Promise<unknown>>(),
  getRefund: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...provider };
});

import type { Session } from "../../app/lib/auth/auth.server";
import { GatewayError } from "../../app/lib/billing/gateway.server";
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";

import {
  businessMonthly,
  proAnnual,
  proMonthly,
  providerAmount,
} from "./billing-fixtures";

const SHOP_ID = "shop-1";
const SECRET_KEY = "secret-1";
const DAY_MS = 24 * 60 * 60 * 1000;

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let runBillingAction: (typeof import("../../app/lib/billing/checkout.server"))["runBillingAction"];
let applyProviderPayment: (typeof import("../../app/lib/billing/activation.server"))["applyProviderPayment"];
let hasProAccess: (typeof import("../../app/lib/billing/entitlement.server"))["hasProAccess"];
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");

const userId = "user-1";

const session = {
  user: {
    id: userId,
    email: "ada@example.com",
    name: "Ada",
    emailVerified: false,
  },
  session: { token: "session-token" },
} as unknown as Session;

function form(values: Record<string, string>): FormData {
  const formData = new FormData();

  for (const [key, value] of Object.entries(values)) {
    formData.set(key, value);
  }

  return formData;
}

function request(): Request {
  return new Request("http://localhost/billing", {
    method: "POST",
    headers: {
      "user-agent": "vitest",
      "x-forwarded-for": "203.0.113.10",
    },
  });
}

function providerPayment(
  overrides: Partial<ProviderPayment> = {},
): ProviderPayment {
  return {
    id: "provider-payment-1",
    status: "pending",
    paid: false,
    test: false,
    amount: { value: providerAmount(proMonthly), currency: "RUB" },
    confirmationUrl: "https://pay.test/checkout",
    paymentMethod: null,
    cancellation: null,
    createdAt: null,
    ...overrides,
  };
}

async function run(values: Record<string, string>) {
  return runBillingAction(request(), form(values), session);
}

function resultOf(outcome: Awaited<ReturnType<typeof runBillingAction>>) {
  if (outcome.type !== "result") throw new Error("expected a result");
  return outcome;
}

async function seedUser(id = userId) {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function payments() {
  return db
    .select()
    .from(billingSchema.payment)
    .orderBy(desc(billingSchema.payment.createdAt));
}

async function seedSubscriptionRow(
  overrides: Partial<typeof billingSchema.subscription.$inferInsert> = {},
) {
  const now = new Date();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: "active",
    amountMinor: proMonthly.amountMinor,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
    currentPeriodEnd: new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000),
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    retryCount: 0,
    isTest: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

async function seedPaymentRow(
  subscriptionId: string,
  overrides: Partial<typeof billingSchema.payment.$inferInsert> = {},
) {
  const now = new Date();
  const paymentId = randomUUID();

  await db.insert(billingSchema.payment).values({
    id: paymentId,
    userId,
    subscriptionId,
    kind: "initial",
    periodIndex: 0,
    attempt: 1,
    idempotencyKey: "checkout:" + paymentId,
    status: "failed",
    amountMinor: proMonthly.amountMinor,
    currency: "RUB",
    failureReason: "superseded",
    receiptState: "none",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  return paymentId;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  runBillingAction = (await import("../../app/lib/billing/checkout.server"))
    .runBillingAction;
  applyProviderPayment = (
    await import("../../app/lib/billing/activation.server")
  ).applyProviderPayment;
  hasProAccess = (await import("../../app/lib/billing/entitlement.server"))
    .hasProAccess;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = SHOP_ID;
  process.env.YOOKASSA_SECRET_KEY = SECRET_KEY;
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_ANNUAL_ENABLED;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;

  provider.createInitialPayment.mockReset();
  provider.getPayment.mockReset();

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

describe("checkout consent", () => {
  it("refuses a submission without the consent box and records nothing", async () => {
    const outcome = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly" }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toMatch(/автоматические платежи/i);
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    await expect(payments()).resolves.toHaveLength(0);
  });
});

describe("checkout amount", () => {
  it("ignores a client-supplied amount and charges the catalogue price", async () => {
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    const outcome = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-monthly",
        amountMinor: "1",
        amount: "0.01",
        consent: "yes",
      }),
    );

    expect(outcome.status).toBe(200);
    expect(outcome.data.confirmationUrl).toBe("https://pay.test/checkout");
    expect(provider.createInitialPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amountMinor: proMonthly.amountMinor,
        currency: "RUB",
      }),
    );

    const [row] = await payments();
    expect(row).toMatchObject({
      amountMinor: proMonthly.amountMinor,
      currency: "RUB",
      status: "pending",
    });
    expect(row.idempotencyKey).toBe("checkout:" + row.id);
  });

  it("records the autopayment and personal-data consents separately", async () => {
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    await run({
      intent: "checkout",
      planId: "pro-monthly",
      consent: "yes",
    });

    const consents = await db
      .select()
      .from(billingSchema.consent)
      .orderBy(desc(billingSchema.consent.kind));

    const kinds = consents.map((row) => row.kind);
    expect(kinds).toHaveLength(2);
    expect(kinds).toContain("autopayment");
    expect(kinds).toContain("personal-data");
    expect(consents.every((row) => row.wordingHash.length === 64)).toBe(true);
    expect(
      consents.every((row) => row.amountMinor === proMonthly.amountMinor),
    ).toBe(true);
    expect(consents.every((row) => row.ipAddress === "203.0.113.10")).toBe(
      true,
    );
  });
});

describe("checkout double submit", () => {
  it("reuses the pending payment and its confirmation URL", async () => {
    provider.createInitialPayment.mockResolvedValue(providerPayment());
    provider.getPayment.mockResolvedValue(providerPayment());

    const first = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );
    const second = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(first.data.confirmationUrl).toBe("https://pay.test/checkout");
    expect(second.data.confirmationUrl).toBe(first.data.confirmationUrl);
    expect(provider.createInitialPayment).toHaveBeenCalledTimes(1);
    await expect(payments()).resolves.toHaveLength(1);

    const subscriptions = await db.select().from(billingSchema.subscription);
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0].status).toBe("incomplete");
  });

  it("replaces a declined checkout instead of reopening its dead page", async () => {
    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment({
        id: "provider-declined",
        confirmationUrl: "https://pay.test/declined",
      }),
    );

    const first = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );
    expect(first.data.confirmationUrl).toBe("https://pay.test/declined");

    provider.getPayment.mockResolvedValue(
      providerPayment({
        id: "provider-declined",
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
    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment({
        id: "provider-fresh",
        confirmationUrl: "https://pay.test/fresh",
      }),
    );

    const second = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(second.data.confirmationUrl).toBe("https://pay.test/fresh");
    expect(provider.createInitialPayment).toHaveBeenCalledTimes(2);

    const rows = await payments();
    expect(rows).toHaveLength(2);

    const abandoned = rows.find(
      (row) => row.providerPaymentId === "provider-declined",
    );
    const fresh = rows.find(
      (row) => row.providerPaymentId === "provider-fresh",
    );

    expect(abandoned).toMatchObject({
      status: "failed",
      failureReason: "provider_abandoned",
    });
    expect(fresh).toMatchObject({
      status: "pending",
      confirmationUrl: "https://pay.test/fresh",
    });
    expect(fresh!.idempotencyKey).toBe("checkout:" + fresh!.id);
  });

  it("activates a payment completed in another tab instead of reusing its URL", async () => {
    provider.createInitialPayment.mockResolvedValue(
      providerPayment({
        id: "provider-paid",
        confirmationUrl: "https://pay.test/paid",
      }),
    );

    await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" });

    provider.getPayment.mockResolvedValue(
      providerPayment({
        id: "provider-paid",
        status: "succeeded",
        paid: true,
        confirmationUrl: "https://pay.test/paid",
        paymentMethod: {
          id: "method-paid",
          saved: true,
          status: "active",
          card: {
            last4: "4444",
            brand: "Mastercard",
            expiryMonth: 12,
            expiryYear: 2030,
          },
        },
      }),
    );

    const second = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(second.status).toBe(200);
    expect(second.data.ok).toBe("Про активирован.");
    expect(provider.createInitialPayment).toHaveBeenCalledTimes(1);
    await expect(payments()).resolves.toHaveLength(1);

    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);
    expect(subscriptionRow.status).toBe("active");
    expect(subscriptionRow.paymentMethodId).toBe("method-paid");
    await expect(hasProAccess(userId)).resolves.toBe(true);
  });

  it("falls back to the stored URL when the provider cannot verify it", async () => {
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" });

    provider.getPayment.mockRejectedValue(
      new GatewayError({
        kind: "timeout",
        message: "timed out",
        retryable: true,
      }),
    );

    const second = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(second.data.confirmationUrl).toBe("https://pay.test/checkout");
    expect(provider.createInitialPayment).toHaveBeenCalledTimes(1);
    await expect(payments()).resolves.toHaveLength(1);
  });
});

describe("checkout provider failures", () => {
  it("keeps a retryable attempt pending so the same idempotency key is reused", async () => {
    provider.createInitialPayment.mockRejectedValue(
      new GatewayError({
        kind: "timeout",
        message: "timed out",
        retryable: true,
      }),
    );

    const outcome = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(outcome.status).toBe(502);
    expect(outcome.data.error).toMatch(/временно недоступен/i);

    const [row] = await payments();
    expect(row.status).toBe("pending");
    expect(row.confirmationUrl).toBeNull();
    expect(row.failureReason).toContain("timeout");
  });

  it("marks a rejected request failed and reports it", async () => {
    provider.createInitialPayment.mockRejectedValue(
      new GatewayError({
        kind: "rejected",
        message: "bad",
        code: "invalid_request",
        retryable: false,
      }),
    );

    const outcome = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(outcome.status).toBe(502);
    expect(outcome.data.error).toMatch(/отклонил запрос/i);

    const [row] = await payments();
    expect(row.status).toBe("failed");
  });

  it("refuses when the provider is unconfigured, before creating a payment", async () => {
    delete process.env.YOOKASSA_SHOP_ID;

    const outcome = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(outcome.status).toBe(503);
    expect(outcome.data.error).toMatch(/не настроена/i);
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    await expect(payments()).resolves.toHaveLength(0);
  });
});

describe("checkout entitlement", () => {
  it("refuses a second purchase while Pro is active", async () => {
    const now = new Date();
    await db.insert(billingSchema.subscription).values({
      id: randomUUID(),
      userId,
      planId: "pro-monthly",
      status: "active",
      amountMinor: proMonthly.amountMinor,
      currency: "RUB",
      interval: "month",
      intervalMonths: 1,
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      periodIndex: 0,
      cancelAtPeriodEnd: false,
      retryCount: 0,
      isTest: false,
      createdAt: now,
      updatedAt: now,
    });

    const outcome = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toMatch(/уже есть активная подписка/i);
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
  });

  it("keeps a past-due row's access, period and card while the recovery checkout waits", async () => {
    const now = new Date();
    const periodStart = new Date(now.getTime() - 30 * DAY_MS);
    const periodEnd = new Date(now.getTime() - DAY_MS);
    const nextRetryAt = new Date(now.getTime() + DAY_MS);
    const canceledAt = new Date(now.getTime() - 2 * DAY_MS);

    await seedSubscriptionRow({
      status: "past_due",
      // The old catalogue price, so the term update is visible too.
      amountMinor: 39_000,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      paymentMethodId: "method-old",
      cardLast4: "1111",
      cardBrand: "Visa",
      cardExpiryMonth: 1,
      cardExpiryYear: 2030,
      retryCount: 1,
      nextRetryAt,
      lastFailureReason: "insufficient_funds",
      cancelAtPeriodEnd: true,
      canceledAt,
    });
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    const outcome = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );

    expect(outcome.status).toBe(200);
    expect(outcome.data.confirmationUrl).toBe("https://pay.test/checkout");
    expect(provider.createInitialPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amountMinor: proMonthly.amountMinor,
        currency: "RUB",
      }),
    );

    // Nothing has been charged yet: even the plan terms stay put until this
    // payment succeeds. Only the pending payment carries the new price.
    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);

    expect(subscriptionRow).toMatchObject({
      status: "past_due",
      planId: "pro-monthly",
      amountMinor: 39_000,
      currency: "RUB",
      interval: "month",
      intervalMonths: 1,
      paymentMethodId: "method-old",
      cardLast4: "1111",
      cardBrand: "Visa",
      cardExpiryMonth: 1,
      cardExpiryYear: 2030,
      retryCount: 1,
      lastFailureReason: "insufficient_funds",
      cancelAtPeriodEnd: true,
    });
    expect(subscriptionRow.currentPeriodStart).toEqual(periodStart);
    expect(subscriptionRow.currentPeriodEnd).toEqual(periodEnd);
    expect(subscriptionRow.nextRetryAt).toEqual(nextRetryAt);
    expect(subscriptionRow.canceledAt).toEqual(canceledAt);

    await expect(hasProAccess(userId)).resolves.toBe(true);

    const [paymentRow] = await payments();
    expect(paymentRow).toMatchObject({
      status: "pending",
      amountMinor: proMonthly.amountMinor,
    });
  });

  it("activates a past-due recovery only when its payment succeeds", async () => {
    const now = new Date();

    await seedSubscriptionRow({
      status: "past_due",
      currentPeriodStart: new Date(now.getTime() - 30 * DAY_MS),
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
      paymentMethodId: "method-old",
      cardLast4: "1111",
      cardBrand: "Visa",
      cardExpiryMonth: 1,
      cardExpiryYear: 2030,
      retryCount: 2,
      nextRetryAt: new Date(now.getTime() + DAY_MS),
      lastFailureReason: "insufficient_funds",
    });
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" });

    const [pending] = await payments();
    const startedAt = Date.now();

    const outcome = await applyProviderPayment(
      pending.id,
      providerPayment({
        status: "succeeded",
        paid: true,
        paymentMethod: {
          id: "method-new",
          saved: true,
          card: {
            last4: "5555",
            brand: "Mastercard",
            expiryMonth: 2,
            expiryYear: 2031,
          },
        },
      }),
    );

    expect(outcome.status).toBe("active");

    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);

    expect(subscriptionRow.status).toBe("active");
    expect(subscriptionRow.currentPeriodStart).toBeInstanceOf(Date);
    expect(
      subscriptionRow.currentPeriodStart!.getTime(),
    ).toBeGreaterThanOrEqual(startedAt);
    expect(subscriptionRow.currentPeriodEnd).toBeInstanceOf(Date);
    expect(subscriptionRow.currentPeriodEnd!.getTime()).toBeGreaterThan(
      subscriptionRow.currentPeriodStart!.getTime(),
    );
    expect(subscriptionRow).toMatchObject({
      paymentMethodId: "method-new",
      cardLast4: "5555",
      cardBrand: "Mastercard",
      cardExpiryMonth: 2,
      cardExpiryYear: 2031,
      retryCount: 0,
      lastFailureReason: null,
      nextRetryAt: null,
      cancelAtPeriodEnd: false,
    });

    await expect(hasProAccess(userId)).resolves.toBe(true);

    const [settled] = await payments();
    expect(settled).toMatchObject({ status: "succeeded" });
    expect(settled.settledAt).toBeInstanceOf(Date);
  });

  it("applies the recovery plan only after its payment succeeds", async () => {
    const now = new Date();

    await seedSubscriptionRow({
      status: "past_due",
      planId: "business-monthly",
      amountMinor: businessMonthly.amountMinor,
      interval: "month",
      intervalMonths: 1,
      currentPeriodStart: new Date(now.getTime() - 30 * DAY_MS),
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
      paymentMethodId: "method-old",
      retryCount: 1,
      nextRetryAt: new Date(now.getTime() + DAY_MS),
      lastFailureReason: "insufficient_funds",
    });
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" });

    // The abandoned page has not changed the next dunning charge.
    const [before] = await db.select().from(billingSchema.subscription);
    expect(before).toMatchObject({
      planId: "business-monthly",
      amountMinor: businessMonthly.amountMinor,
      interval: "month",
      intervalMonths: 1,
    });

    const [pending] = await payments();

    const outcome = await applyProviderPayment(
      pending.id,
      providerPayment({
        status: "succeeded",
        paid: true,
        paymentMethod: {
          id: "method-new",
          saved: true,
          card: {
            last4: "5555",
            brand: "Mastercard",
            expiryMonth: 2,
            expiryYear: 2031,
          },
        },
      }),
    );

    expect(outcome.status).toBe("active");

    const [after] = await db.select().from(billingSchema.subscription);
    expect(after).toMatchObject({
      planId: "pro-monthly",
      amountMinor: proMonthly.amountMinor,
      interval: "month",
      intervalMonths: 1,
      status: "active",
    });
  });

  it("settles a duplicate initial payment without extending the subscription", async () => {
    const periodEnd = new Date(Date.now() + 10 * DAY_MS);

    await seedSubscriptionRow({
      status: "active",
      periodIndex: 2,
      currentPeriodEnd: periodEnd,
    });

    const [active] = await db.select().from(billingSchema.subscription);
    const duplicateId = await seedPaymentRow(active.id, {
      kind: "initial",
      status: "pending",
      amountMinor: proMonthly.amountMinor,
      idempotencyKey: "checkout:duplicate",
    });
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    const outcome = await applyProviderPayment(
      duplicateId,
      providerPayment({
        status: "succeeded",
        paid: true,
        paymentMethod: {
          id: "method-new",
          saved: true,
          card: {
            last4: "5555",
            brand: "Mastercard",
            expiryMonth: 2,
            expiryYear: 2031,
          },
        },
      }),
    );

    expect(outcome.status).toBe("stale");

    const [row] = await db.select().from(billingSchema.subscription);
    expect(row.currentPeriodEnd).toEqual(periodEnd);
    expect(row.periodIndex).toBe(2);

    const duplicate = (await payments()).find(
      (entry) => entry.id === duplicateId,
    );
    expect(duplicate).toMatchObject({ status: "succeeded" });
    expect(duplicate?.settledAt).toBeInstanceOf(Date);
  });

  it("gives a restarted subscription a renewal index above the old era", async () => {
    const now = new Date();

    await seedSubscriptionRow({
      id: "sub-old",
      status: "canceled",
      periodIndex: 3,
      cancelAtPeriodEnd: false,
      currentPeriodStart: new Date(now.getTime() - 40 * DAY_MS),
      currentPeriodEnd: new Date(now.getTime() - 10 * DAY_MS),
    });
    await seedPaymentRow("sub-old", {
      kind: "renewal",
      periodIndex: 4,
      status: "succeeded",
      idempotencyKey: "renewal:sub-old:4",
      providerPaymentId: "provider-old-4",
      settledAt: new Date(now.getTime() - 10 * DAY_MS),
    });
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    const checkout = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );
    expect(checkout.status).toBe(200);

    const pending = (await payments()).find((row) => row.status === "pending");
    expect(pending).toBeDefined();

    const outcome = await applyProviderPayment(
      pending!.id,
      providerPayment({
        status: "succeeded",
        paid: true,
        paymentMethod: {
          id: "method-new",
          saved: true,
          card: {
            last4: "5555",
            brand: "Mastercard",
            expiryMonth: 2,
            expiryYear: 2031,
          },
        },
      }),
    );

    expect(outcome.status).toBe("active");

    const [row] = await db.select().from(billingSchema.subscription);
    // Old era held indexes 3 and 4; the restart must reserve 5 so the next
    // renewal (6) cannot collide with an old idempotency key.
    expect(row.periodIndex).toBe(5);
  });

  it("leaves a past-due row and its stored card alone when the recovery is abandoned", async () => {
    const now = new Date();
    const periodStart = new Date(now.getTime() - 30 * DAY_MS);
    const periodEnd = new Date(now.getTime() - DAY_MS);

    await seedSubscriptionRow({
      status: "past_due",
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      paymentMethodId: "method-old",
      cardLast4: "1111",
      cardBrand: "Visa",
      cardExpiryMonth: 1,
      cardExpiryYear: 2030,
      retryCount: 1,
      nextRetryAt: new Date(now.getTime() + DAY_MS),
      lastFailureReason: "insufficient_funds",
    });
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" });

    const [pending] = await payments();

    // The payer closes the provider page; the provider reports the payment
    // cancelled. Nothing was charged, so the old card and dunning access stay.
    const outcome = await applyProviderPayment(
      pending.id,
      providerPayment({
        status: "canceled",
        paid: false,
        cancellation: { party: "yookassa", reason: "payment_canceled" },
      }),
    );

    expect(outcome.status).toBe("failed");

    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);

    expect(subscriptionRow).toMatchObject({
      status: "past_due",
      paymentMethodId: "method-old",
      cardLast4: "1111",
      cardBrand: "Visa",
      retryCount: 1,
      lastFailureReason: "insufficient_funds",
    });
    expect(subscriptionRow.currentPeriodStart).toEqual(periodStart);
    expect(subscriptionRow.currentPeriodEnd).toEqual(periodEnd);

    await expect(hasProAccess(userId)).resolves.toBe(true);

    const [canceled] = await payments();
    expect(canceled).toMatchObject({ status: "canceled" });
  });

  it("does not sell the annual plan while the switch is off", async () => {
    process.env.BILLING_ANNUAL_ENABLED = "false";

    const outcome = resultOf(
      await run({ intent: "checkout", planId: "pro-annual", consent: "yes" }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toMatch(/недоступен/i);
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
  });
});

describe("checkout plan change", () => {
  it("supersedes a pending monthly checkout when the annual plan is requested", async () => {
    provider.createInitialPayment.mockRejectedValueOnce(
      new GatewayError({
        kind: "timeout",
        message: "timed out",
        retryable: true,
      }),
    );

    const first = resultOf(
      await run({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
    );
    expect(first.status).toBe(502);

    const [oldPayment] = await payments();
    expect(oldPayment).toMatchObject({
      status: "pending",
      amountMinor: proMonthly.amountMinor,
    });

    process.env.BILLING_ANNUAL_ENABLED = "true";
    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment({
        amount: { value: providerAmount(proAnnual), currency: "RUB" },
      }),
    );

    const second = resultOf(
      await run({ intent: "checkout", planId: "pro-annual", consent: "yes" }),
    );
    expect(second.status).toBe(200);

    const rows = await payments();
    expect(rows).toHaveLength(2);

    const superseded = rows.find((row) => row.id === oldPayment.id);
    const fresh = rows.find((row) => row.id !== oldPayment.id);

    expect(superseded).toMatchObject({
      status: "failed",
      failureReason: "superseded",
      amountMinor: proMonthly.amountMinor,
    });
    expect(fresh).toMatchObject({
      status: "pending",
      amountMinor: proAnnual.amountMinor,
      currency: "RUB",
    });
    expect(fresh!.idempotencyKey).toBe("checkout:" + fresh!.id);
    expect(fresh!.idempotencyKey).not.toBe(oldPayment.idempotencyKey);

    expect(provider.createInitialPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({
        amountMinor: proAnnual.amountMinor,
        idempotencyKey: fresh!.idempotencyKey,
      }),
    );

    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);

    expect(subscriptionRow).toMatchObject({
      status: "incomplete",
      planId: "pro-annual",
      amountMinor: proAnnual.amountMinor,
      interval: "year",
      intervalMonths: 12,
    });
  });

  it("does not activate a superseded payment paid through a stale provider page", async () => {
    const subscriptionId = randomUUID();

    await seedSubscriptionRow({
      id: subscriptionId,
      status: "incomplete",
      planId: "pro-annual",
      amountMinor: proAnnual.amountMinor,
      interval: "year",
      intervalMonths: 12,
      currentPeriodStart: null,
      currentPeriodEnd: null,
    });
    const oldPaymentId = await seedPaymentRow(subscriptionId, {
      status: "failed",
      failureReason: "superseded",
      amountMinor: proMonthly.amountMinor,
    });

    const outcome = await applyProviderPayment(
      oldPaymentId,
      providerPayment({
        id: "provider-old-page",
        status: "succeeded",
        paid: true,
        amount: { value: providerAmount(proMonthly), currency: "RUB" },
      }),
    );

    expect(outcome).toEqual({
      status: "failed",
      paymentId: oldPaymentId,
      reason: "superseded",
    });

    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);

    expect(subscriptionRow.status).toBe("incomplete");
    expect(subscriptionRow.currentPeriodEnd).toBeNull();
    await expect(hasProAccess(userId)).resolves.toBe(false);

    const [paymentRow] = await db.select().from(billingSchema.payment);

    expect(paymentRow).toMatchObject({
      status: "failed",
      failureReason: "superseded",
      providerPaymentId: "provider-old-page",
    });
    expect(paymentRow.settledAt).toBeInstanceOf(Date);
  });

  it("refunds a superseded payment that the provider nevertheless settled", async () => {
    const subscriptionId = randomUUID();

    await seedSubscriptionRow({
      id: subscriptionId,
      status: "incomplete",
      planId: "pro-annual",
      amountMinor: proAnnual.amountMinor,
      interval: "year",
      intervalMonths: 12,
      currentPeriodStart: null,
      currentPeriodEnd: null,
    });
    const oldPaymentId = await seedPaymentRow(subscriptionId, {
      status: "failed",
      failureReason: "superseded",
      amountMinor: proMonthly.amountMinor,
    });

    provider.createRefund.mockResolvedValueOnce({
      id: "provider-refund-1",
      status: "succeeded",
      amount: { value: providerAmount(proMonthly), currency: "RUB" },
      createdAt: null,
    });

    const outcome = await applyProviderPayment(
      oldPaymentId,
      providerPayment({
        id: "provider-old-page",
        status: "succeeded",
        paid: true,
        amount: { value: providerAmount(proMonthly), currency: "RUB" },
      }),
    );

    expect(outcome.status).toBe("failed");

    const refunds = await db.select().from(billingSchema.refund);

    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      paymentId: oldPaymentId,
      reason: "superseded_checkout",
      amountMinor: proMonthly.amountMinor,
      status: "succeeded",
    });
    expect(provider.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        providerPaymentId: "provider-old-page",
        amountMinor: proMonthly.amountMinor,
      }),
    );

    provider.createRefund.mockReset();
  });

  it("refunds a duplicate initial payment that settles on an active subscription", async () => {
    const subscriptionId = randomUUID();

    await seedSubscriptionRow({ id: subscriptionId, status: "active" });
    const duplicatePaymentId = await seedPaymentRow(subscriptionId, {
      status: "pending",
      failureReason: null,
    });

    provider.createRefund.mockResolvedValueOnce({
      id: "provider-refund-2",
      status: "succeeded",
      amount: { value: providerAmount(proMonthly), currency: "RUB" },
      createdAt: null,
    });

    const outcome = await applyProviderPayment(
      duplicatePaymentId,
      providerPayment({
        id: "provider-duplicate",
        status: "succeeded",
        paid: true,
        amount: { value: providerAmount(proMonthly), currency: "RUB" },
        paymentMethod: {
          id: "method-1",
          saved: true,
          status: "active",
          card: {
            last4: "4242",
            brand: "Visa",
            expiryMonth: 12,
            expiryYear: 2030,
          },
        },
      }),
    );

    expect(outcome.status).toBe("stale");

    const refunds = await db.select().from(billingSchema.refund);

    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      paymentId: duplicatePaymentId,
      reason: "duplicate_initial",
      amountMinor: proMonthly.amountMinor,
      status: "succeeded",
    });
    expect(provider.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        providerPaymentId: "provider-duplicate",
        amountMinor: proMonthly.amountMinor,
      }),
    );

    provider.createRefund.mockReset();
  });
});
