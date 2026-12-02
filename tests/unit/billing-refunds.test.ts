process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const gateway = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  createRenewalPayment: vi.fn<() => Promise<unknown>>(),
  getPayment: vi.fn<() => Promise<unknown>>(),
  createRefund: vi.fn<(input: unknown) => Promise<unknown>>(),
  getRefund: vi.fn<(id: string) => Promise<unknown>>(),
}));

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...gateway };
});

import type { Session } from "../../app/lib/auth/auth.server";
import { runAccountAction } from "../../app/lib/auth/account.server";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";
import { runBillingAction } from "../../app/lib/billing/checkout.server";
import { recordCheckoutConsents } from "../../app/lib/billing/consent.server";
import { hasProAccess } from "../../app/lib/billing/entitlement.server";
import {
  GatewayError,
  type ProviderRefund,
} from "../../app/lib/billing/gateway.server";
import {
  applyProviderRefund,
  cancelNowWithRefund,
  refundAmountForCancellation,
  retryPendingRefunds,
} from "../../app/lib/billing/refunds.server";
import { handleYooKassaWebhook } from "../../app/lib/billing/webhooks.server";
import {
  calculateProRataRefund,
  formatAmountMinor,
} from "../../app/lib/billing/plans.server";
import { formatRuDate } from "../../app/lib/utils/dates";

const DAY_MS = 24 * 60 * 60 * 1000;
const userId = "user-1";
const SHOP_ID = "shop-1";
const SECRET_KEY = "secret-1";
const ALLOWED_IP = "203.0.113.10";

/** A fixed 30-day period so the pro-rata figure is exact, not clock-flaky. */
const periodStart = new Date("2026-11-01T00:00:00.000Z");
const periodEnd = new Date("2026-12-01T00:00:00.000Z");
const midPeriod = new Date("2026-11-11T00:00:00.000Z");
const unusedMinor = calculateProRataRefund({
  amountMinor: 49_000,
  periodStart,
  periodEnd,
  at: midPeriod,
});

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");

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
      "x-forwarded-for": ALLOWED_IP,
    },
  });
}

function providerRefund(
  overrides: Partial<ProviderRefund> = {},
): ProviderRefund {
  return {
    id: "provider-refund-1",
    status: "succeeded",
    amount: { value: "326.66", currency: "RUB" },
    createdAt: null,
    ...overrides,
  };
}

async function seedUser() {
  await db.insert(schema.user).values({
    id: userId,
    name: "Ada",
    email: "ada@example.com",
    emailVerified: false,
  });
}

async function seedSubscription(
  overrides: Partial<typeof billingSchema.subscription.$inferInsert> = {},
) {
  const now = new Date();
  const row = {
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: "active" as const,
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month" as const,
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
    consentId: null,
    retryCount: 0,
    nextRetryAt: null,
    lastFailureReason: null,
    renewalClaimedAt: null,
    isTest: false,
    canceledAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };

  await db.insert(billingSchema.subscription).values(row);

  return row;
}

async function seedPayment(
  subscriptionId: string,
  overrides: Partial<typeof billingSchema.payment.$inferInsert> = {},
) {
  const now = new Date();
  const id = randomUUID();
  const row = {
    id,
    userId,
    subscriptionId,
    kind: "initial" as const,
    periodIndex: 0,
    attempt: 1,
    providerPaymentId: "provider-" + id,
    idempotencyKey: "checkout:" + id,
    status: "succeeded" as const,
    amountMinor: 49_000,
    currency: "RUB",
    confirmationUrl: null,
    isTest: false,
    cancellationParty: null,
    cancellationReason: null,
    failureReason: null,
    receiptState: "none" as const,
    createdAt: now,
    updatedAt: now,
    settledAt: now,
    ...overrides,
  };

  await db.insert(billingSchema.payment).values(row);

  return row;
}

async function seedRefund(
  payment: { id: string; subscriptionId: string },
  overrides: Partial<typeof billingSchema.refund.$inferInsert> = {},
) {
  const now = new Date();
  const row = {
    id: randomUUID(),
    userId,
    subscriptionId: payment.subscriptionId,
    paymentId: payment.id,
    providerRefundId: null,
    idempotencyKey: "refund:" + payment.id,
    status: "pending" as const,
    amountMinor: unusedMinor,
    currency: "RUB",
    reason: "cancelled_now_pro_rata",
    receiptState: "none" as const,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    ...overrides,
  };

  await db.insert(billingSchema.refund).values(row);

  return row;
}

async function seedConsents(subscriptionId: string) {
  await recordCheckoutConsents({
    userId,
    subscriptionId,
    amountMinor: 49_000,
    currency: "RUB",
    period: "1 месяц",
    ipAddress: ALLOWED_IP,
    userAgent: "vitest",
  });
}

async function subscriptionRow() {
  const [row] = await db
    .select()
    .from(billingSchema.subscription)
    .where(eq(billingSchema.subscription.userId, userId))
    .limit(1);

  return row ?? null;
}

async function refundRows() {
  return db
    .select()
    .from(billingSchema.refund)
    .orderBy(desc(billingSchema.refund.createdAt));
}

async function consentRows() {
  return db.select().from(billingSchema.consent);
}

/**
 * The computed refund depends on the wall clock in a flow test, so the mock
 * echoes the amount we sent; that is what a real provider does and it keeps the
 * assertion on the user-visible message, not on a drifting figure.
 */
function echoRefundAmount() {
  gateway.createRefund.mockImplementation(async (input) => {
    const sent = input as { amountMinor: number; currency: string };

    return providerRefund({
      amount: {
        value: formatAmountMinor(sent.amountMinor),
        currency: sent.currency,
      },
    });
  });
}

function webhookRequest(objectId: string, ip = ALLOWED_IP): Request {
  return new Request("https://app.test/api/webhooks/yookassa", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify({
      type: "notification",
      event: "refund.succeeded",
      object: { id: objectId, status: "succeeded" },
    }),
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  for (const fn of Object.values(gateway)) fn.mockReset();
  resetRateLimits();

  process.env.YOOKASSA_SHOP_ID = SHOP_ID;
  process.env.YOOKASSA_SECRET_KEY = SECRET_KEY;
  process.env.BILLING_WEBHOOK_IPS = "203.0.113.0/24";
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_RECEIPT_VAT_CODE;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

describe("provider-safe refund amount", () => {
  it("rounds a near-full refund up to the whole charge", () => {
    expect(
      refundAmountForCancellation({
        chargeAmountMinor: 49_000,
        alreadyRefundedMinor: 0,
        unusedMinor: 48_999,
      }),
    ).toBe(49_000);
  });

  it("treats exactly one ruble left as too small for a partial refund", () => {
    expect(
      refundAmountForCancellation({
        chargeAmountMinor: 49_000,
        alreadyRefundedMinor: 0,
        unusedMinor: 48_900,
      }),
    ).toBe(49_000);
  });

  it("keeps a partial refund when more than one ruble is left behind", () => {
    expect(
      refundAmountForCancellation({
        chargeAmountMinor: 49_000,
        alreadyRefundedMinor: 0,
        unusedMinor: 48_899,
      }),
    ).toBe(48_899);
  });

  it("never exceeds the unrefunded remainder of the charge", () => {
    expect(
      refundAmountForCancellation({
        chargeAmountMinor: 10_000,
        alreadyRefundedMinor: 0,
        unusedMinor: 49_000,
      }),
    ).toBe(10_000);
  });

  it("uses what is left after an earlier partial refund", () => {
    expect(
      refundAmountForCancellation({
        chargeAmountMinor: 49_000,
        alreadyRefundedMinor: 100,
        unusedMinor: 49_000,
      }),
    ).toBe(48_900);
  });

  it("refunds nothing when the period is fully used", () => {
    expect(
      refundAmountForCancellation({
        chargeAmountMinor: 49_000,
        alreadyRefundedMinor: 0,
        unusedMinor: 0,
      }),
    ).toBe(0);
  });
});

describe("cancel now with a refund", () => {
  it("ends access now and refunds the unused part of the paid period", async () => {
    const subscriptionRowBefore = await seedSubscription();
    const payment = await seedPayment(subscriptionRowBefore.id);
    await seedConsents(subscriptionRowBefore.id);
    gateway.createRefund.mockResolvedValue(providerRefund());

    const outcome = await cancelNowWithRefund(userId, "account", midPeriod);

    expect(outcome.status).toBe("canceled");
    if (outcome.status !== "canceled") throw new Error("unreachable");

    expect(outcome.endedAt).toEqual(midPeriod);
    expect(outcome.refund).toMatchObject({
      amountMinor: unusedMinor,
      currency: "RUB",
      status: "succeeded",
    });
    expect(unusedMinor).toBe(32_666);

    expect(gateway.createRefund).toHaveBeenCalledTimes(1);
    expect(gateway.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        providerPaymentId: payment.providerPaymentId,
        amountMinor: unusedMinor,
        currency: "RUB",
        idempotencyKey: "refund:" + payment.id,
      }),
    );

    const row = await subscriptionRow();
    expect(row).toMatchObject({
      status: "canceled",
      cancelAtPeriodEnd: false,
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
      cardExpiryMonth: null,
      cardExpiryYear: null,
      canceledAt: midPeriod,
    });
    await expect(hasProAccess(userId, midPeriod)).resolves.toBe(false);

    const refunds = await refundRows();
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      paymentId: payment.id,
      idempotencyKey: "refund:" + payment.id,
      providerRefundId: "provider-refund-1",
      status: "succeeded",
      amountMinor: unusedMinor,
    });
    expect(refunds[0].completedAt).toEqual(midPeriod);

    const consents = await consentRows();
    const autopayment = consents.find((entry) => entry.kind === "autopayment");
    expect(autopayment?.revokedAt).toEqual(midPeriod);
    expect(autopayment?.revocationChannel).toBe("account");
  });

  it("creates one refund row and makes one provider call when cancellation repeats", async () => {
    const subscriptionRowBefore = await seedSubscription();
    const payment = await seedPayment(subscriptionRowBefore.id);
    gateway.createRefund.mockResolvedValue(
      providerRefund({ status: "pending" }),
    );

    const first = await cancelNowWithRefund(userId, "account", midPeriod);
    const second = await cancelNowWithRefund(userId, "account", midPeriod);

    expect(gateway.createRefund).toHaveBeenCalledTimes(1);
    await expect(refundRows()).resolves.toHaveLength(1);

    if (first.status !== "canceled" || second.status !== "canceled") {
      throw new Error("expected cancellation");
    }

    expect(second.refund?.id).toBe(first.refund?.id);
    expect(second.refund?.status).toBe("pending");
    expect(second.endedAt).toEqual(midPeriod);

    const [row] = await refundRows();
    expect(row.paymentId).toBe(payment.id);
    expect(row.status).toBe("pending");
  });

  it("leaves the refund pending when the provider fails, and a later retry succeeds", async () => {
    const subscriptionRowBefore = await seedSubscription();
    const payment = await seedPayment(subscriptionRowBefore.id);
    gateway.createRefund.mockRejectedValue(
      new GatewayError({
        kind: "timeout",
        message: "timed out",
        retryable: true,
      }),
    );

    const outcome = await cancelNowWithRefund(userId, "account", midPeriod);

    if (outcome.status !== "canceled") throw new Error("expected cancellation");
    expect(outcome.refund?.status).toBe("pending");
    expect((await subscriptionRow())?.status).toBe("canceled");

    const [stored] = await refundRows();
    expect(stored).toMatchObject({
      status: "pending",
      providerRefundId: null,
      amountMinor: unusedMinor,
    });

    gateway.createRefund.mockResolvedValue(providerRefund());

    const retried = await retryPendingRefunds(
      new Date(midPeriod.getTime() + DAY_MS),
    );

    expect(retried).toEqual({
      scanned: 1,
      succeeded: 1,
      pending: 0,
      skipped: 0,
    });
    expect(gateway.createRefund).toHaveBeenCalledTimes(2);
    expect(gateway.createRefund).toHaveBeenLastCalledWith(
      expect.objectContaining({
        idempotencyKey: "refund:" + payment.id,
        amountMinor: unusedMinor,
      }),
    );

    const [settled] = await refundRows();
    expect(settled.status).toBe("succeeded");
    expect(settled.providerRefundId).toBe("provider-refund-1");
  });

  it("re-fetches a refund that already has a provider id instead of creating it", async () => {
    const subscriptionRowBefore = await seedSubscription();
    const payment = await seedPayment(subscriptionRowBefore.id);
    await seedRefund(payment, { providerRefundId: "provider-refund-9" });
    gateway.getRefund.mockResolvedValue(
      providerRefund({ id: "provider-refund-9" }),
    );

    const result = await retryPendingRefunds(midPeriod);

    expect(result).toEqual({
      scanned: 1,
      succeeded: 1,
      pending: 0,
      skipped: 0,
    });
    expect(gateway.getRefund).toHaveBeenCalledWith("provider-refund-9");
    expect(gateway.createRefund).not.toHaveBeenCalled();
  });

  it("never refunds a test payment", async () => {
    const subscriptionRowBefore = await seedSubscription();
    await seedPayment(subscriptionRowBefore.id, { isTest: true });

    const outcome = await cancelNowWithRefund(userId, "account", midPeriod);

    if (outcome.status !== "canceled") throw new Error("expected cancellation");
    expect(outcome.refund).toBeNull();
    expect(outcome.noRefundReason).toBe("test_charge");
    expect(gateway.createRefund).not.toHaveBeenCalled();
    await expect(refundRows()).resolves.toHaveLength(0);
    expect((await subscriptionRow())?.status).toBe("canceled");
  });

  it("makes no provider call when there is no successful charge", async () => {
    const subscriptionRowBefore = await seedSubscription();
    await seedPayment(subscriptionRowBefore.id, { status: "failed" });

    const outcome = await cancelNowWithRefund(userId, "account", midPeriod);

    if (outcome.status !== "canceled") throw new Error("expected cancellation");
    expect(outcome.refund).toBeNull();
    expect(outcome.noRefundReason).toBe("no_successful_charge");
    for (const fn of Object.values(gateway)) {
      expect(fn).not.toHaveBeenCalled();
    }
    await expect(refundRows()).resolves.toHaveLength(0);
    expect((await subscriptionRow())?.status).toBe("canceled");
  });

  it("refunds the whole charge when the pro-rata remainder is below the provider minimum", async () => {
    const subscriptionRowBefore = await seedSubscription();
    const payment = await seedPayment(subscriptionRowBefore.id);
    echoRefundAmount();

    // One minute into the period: the unused fraction is 489.98, which would
    // leave two kopeck on the payment. YooKassa rejects a partial refund that
    // leaves one ruble or less, so the only accepted operation is a full one.
    const justAfterStart = new Date(periodStart.getTime() + 60_000);
    const outcome = await cancelNowWithRefund(
      userId,
      "account",
      justAfterStart,
    );

    if (outcome.status !== "canceled") throw new Error("expected cancellation");

    expect(outcome.refund).toMatchObject({
      amountMinor: 49_000,
      status: "succeeded",
    });
    expect(gateway.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        providerPaymentId: payment.providerPaymentId,
        amountMinor: 49_000,
        currency: "RUB",
        idempotencyKey: "refund:" + payment.id,
      }),
    );

    const [stored] = await refundRows();
    expect(stored.amountMinor).toBe(49_000);
  });

  it("caps the refund at what the successful charge actually took", async () => {
    const subscriptionRowBefore = await seedSubscription();
    // The frozen price is 490.00 but this charge took 100.00, so the refund
    // cannot exceed the smaller figure even though the pro-rata maths is larger.
    await seedPayment(subscriptionRowBefore.id, { amountMinor: 10_000 });
    gateway.createRefund.mockResolvedValue(
      providerRefund({ amount: { value: "100.00", currency: "RUB" } }),
    );

    const outcome = await cancelNowWithRefund(userId, "account", midPeriod);

    if (outcome.status !== "canceled") throw new Error("expected cancellation");
    expect(outcome.refund?.amountMinor).toBe(10_000);
    expect(gateway.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: 10_000 }),
    );
    expect((await refundRows())[0].amountMinor).toBe(10_000);
  });

  it("cancels without a provider refund once the paid period is over", async () => {
    const subscriptionRowBefore = await seedSubscription();
    await seedPayment(subscriptionRowBefore.id);
    const afterEnd = new Date(periodEnd.getTime() + DAY_MS);

    const outcome = await cancelNowWithRefund(userId, "account", afterEnd);

    if (outcome.status !== "canceled") throw new Error("expected cancellation");
    expect(outcome.refund).toBeNull();
    expect(outcome.noRefundReason).toBe("nothing_unused");
    expect(gateway.createRefund).not.toHaveBeenCalled();
    await expect(refundRows()).resolves.toHaveLength(0);
    expect((await subscriptionRow())?.status).toBe("canceled");
  });

  it("reports that there is no subscription to cancel", async () => {
    const outcome = await cancelNowWithRefund(userId, "account", midPeriod);

    expect(outcome).toEqual({ status: "no_subscription" });
    expect(gateway.createRefund).not.toHaveBeenCalled();
  });
});

describe("fiscal receipts for a partial refund", () => {
  it("sends no receipt in the self-employed mode", async () => {
    const subscriptionRowBefore = await seedSubscription();
    await seedPayment(subscriptionRowBefore.id);
    gateway.createRefund.mockResolvedValue(providerRefund());

    await cancelNowWithRefund(userId, "account", midPeriod);

    expect(gateway.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({ receipt: undefined }),
    );
  });

  it("sends a receipt whose item total is the refund amount in provider mode", async () => {
    process.env.BILLING_FISCAL_MODE = "provider";
    process.env.BILLING_RECEIPT_VAT_CODE = "1";

    const subscriptionRowBefore = await seedSubscription();
    await seedPayment(subscriptionRowBefore.id);
    gateway.createRefund.mockResolvedValue(providerRefund());

    await cancelNowWithRefund(userId, "account", midPeriod);

    expect(gateway.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        receipt: expect.objectContaining({
          customerEmail: "ada@example.com",
          amountMinor: unusedMinor,
          currency: "RUB",
          vatCode: 1,
        }),
      }),
    );

    const [row] = await refundRows();
    expect(row.receiptState).toBe("pending");
  });

  it("waits instead of sending a refund without the required tax code", async () => {
    process.env.BILLING_FISCAL_MODE = "provider";
    delete process.env.BILLING_RECEIPT_VAT_CODE;

    const subscriptionRowBefore = await seedSubscription();
    await seedPayment(subscriptionRowBefore.id);

    const outcome = await cancelNowWithRefund(userId, "account", midPeriod);

    if (outcome.status !== "canceled") throw new Error("expected cancellation");
    expect(outcome.refund?.status).toBe("pending");
    expect(gateway.createRefund).not.toHaveBeenCalled();
  });
});

describe("refund notifications", () => {
  it("applies a duplicate notification once", async () => {
    const subscriptionRowBefore = await seedSubscription();
    const payment = await seedPayment(subscriptionRowBefore.id);
    const stored = await seedRefund(payment, {
      providerRefundId: "provider-refund-1",
    });
    gateway.getRefund.mockResolvedValue(providerRefund());

    const first = await handleYooKassaWebhook(
      webhookRequest("provider-refund-1"),
    );
    const second = await handleYooKassaWebhook(
      webhookRequest("provider-refund-1"),
    );

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ status: "ok" });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ status: "duplicate" });
    expect(gateway.getRefund).toHaveBeenCalledTimes(1);

    const [row] = await refundRows();
    expect(row.id).toBe(stored.id);
    expect(row.status).toBe("succeeded");
  });

  it("applies the provider record only once even if it is replayed", async () => {
    const subscriptionRowBefore = await seedSubscription();
    const payment = await seedPayment(subscriptionRowBefore.id);
    const stored = await seedRefund(payment, {
      providerRefundId: "provider-refund-1",
    });

    const first = await applyProviderRefund(
      stored.id,
      providerRefund(),
      midPeriod,
    );
    const firstRow = (await refundRows())[0];
    const second = await applyProviderRefund(
      stored.id,
      providerRefund(),
      new Date(midPeriod.getTime() + DAY_MS),
    );
    const secondRow = (await refundRows())[0];

    expect(first.status).toBe("succeeded");
    expect(second.status).toBe("succeeded");
    expect(secondRow.completedAt).toEqual(firstRow.completedAt);
    expect(secondRow.completedAt).toEqual(midPeriod);
  });

  it("acknowledges a refund that is not ours without changing state", async () => {
    const subscriptionRowBefore = await seedSubscription();
    const payment = await seedPayment(subscriptionRowBefore.id);
    await seedRefund(payment, { providerRefundId: "provider-refund-1" });
    gateway.getRefund.mockResolvedValue(
      providerRefund({ id: "provider-refund-other" }),
    );

    const response = await handleYooKassaWebhook(
      webhookRequest("provider-refund-other"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "unknown_object" });
    expect((await refundRows())[0].status).toBe("pending");
  });

  it("rejects a notification from outside the published ranges", async () => {
    const response = await handleYooKassaWebhook(
      webhookRequest("provider-refund-1", "198.51.100.7"),
    );

    expect(response.status).toBe(403);
    expect(gateway.getRefund).not.toHaveBeenCalled();
  });
});

describe("the cancel-now intent", () => {
  it("reports the refund and the access end date on the billing page", async () => {
    const now = new Date();
    const subscriptionRowBefore = await seedSubscription({
      currentPeriodStart: new Date(now.getTime() - 10 * DAY_MS),
      currentPeriodEnd: new Date(now.getTime() + 20 * DAY_MS),
    });
    await seedPayment(subscriptionRowBefore.id, { createdAt: now });
    echoRefundAmount();

    const outcome = await runBillingAction(
      request(),
      form({ intent: "cancel-now" }),
      session,
    );

    if (outcome.type !== "result") throw new Error("expected a result");
    expect(outcome.status).toBe(200);
    expect(outcome.data.ok).toContain("Доступ закончился " + formatRuDate(now));
    expect(outcome.data.ok).toMatch(/возвращена на карту/i);
    expect((await subscriptionRow())?.status).toBe("canceled");
  });

  it("works from the account page through the account flow", async () => {
    const now = new Date();
    const subscriptionRowBefore = await seedSubscription({
      currentPeriodStart: new Date(now.getTime() - 10 * DAY_MS),
      currentPeriodEnd: new Date(now.getTime() + 20 * DAY_MS),
    });
    await seedPayment(subscriptionRowBefore.id, { createdAt: now });
    echoRefundAmount();

    const outcome = await runAccountAction(
      request(),
      form({ intent: "cancel-now" }),
      session,
    );

    if (outcome.type !== "result") throw new Error("expected a result");
    expect(outcome.status).toBe(200);
    expect(outcome.data.ok).toMatch(/в ожидании|возвращена/i);
    expect((await subscriptionRow())?.status).toBe("canceled");
  });

  it("refuses when there is nothing to cancel", async () => {
    const outcome = await runBillingAction(
      request(),
      form({ intent: "cancel-now" }),
      session,
    );

    if (outcome.type !== "result") throw new Error("expected a result");
    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toMatch(/Нет подписки/i);
  });
});

describe("stray charges", () => {
  it("retries a pending refund for a superseded failed payment", async () => {
    const activeSubscription = await seedSubscription();
    const payment = await seedPayment(activeSubscription.id, {
      status: "failed",
      failureReason: "superseded",
      amountMinor: 49_000,
    });
    const refund = await seedRefund(payment, {
      reason: "superseded_checkout",
      amountMinor: 49_000,
    });
    echoRefundAmount();

    const result = await retryPendingRefunds(new Date());

    expect(result.succeeded).toBe(1);

    const [row] = await refundRows();

    expect(row).toMatchObject({ id: refund.id, status: "succeeded" });
    expect(gateway.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        providerPaymentId: payment.providerPaymentId,
        amountMinor: 49_000,
      }),
    );
  });
});
