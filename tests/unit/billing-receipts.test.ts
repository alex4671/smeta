process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const provider = vi.hoisted(() => ({
  createInitialPayment: vi.fn<(input: unknown) => Promise<unknown>>(),
  createRenewalPayment: vi.fn<(input: unknown) => Promise<unknown>>(),
  getPayment: vi.fn<(id: string) => Promise<unknown>>(),
  createRefund: vi.fn<(input: unknown) => Promise<unknown>>(),
  getRefund: vi.fn<(id: string) => Promise<unknown>>(),
}));

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...provider };
});

import type { Session } from "../../app/lib/auth/auth.server";
import {
  billingConfig,
  type BillingConfig,
} from "../../app/lib/billing/config.server";
import { runBillingAction } from "../../app/lib/billing/checkout.server";
import { proAnnual, proMonthly, providerAmount } from "./billing-fixtures";
import type {
  GatewayReceipt,
  ProviderPayment,
  ProviderRefund,
} from "../../app/lib/billing/gateway.server";
import {
  addMonthsClamped,
  formatAmountMinor,
} from "../../app/lib/billing/plans.server";
import { formatRuDate } from "../../app/lib/utils/dates";
import {
  chargeReceipt,
  refundReceipt,
} from "../../app/lib/billing/receipts.server";
import { cancelNowWithRefund } from "../../app/lib/billing/refunds.server";
import { runRenewalTick } from "../../app/lib/billing/renewals.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");

const DAY_MS = 24 * 60 * 60 * 1000;
const userId = "user-1";
const SHOP_ID = "shop-1";
const SECRET_KEY = "secret-1";

function session(email: string | null = "ada@example.com"): Session {
  return {
    user: {
      id: userId,
      email,
      name: "Ada",
      emailVerified: false,
    },
    session: { token: "session-token" },
  } as unknown as Session;
}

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

function providerConfig(overrides: Partial<BillingConfig> = {}): BillingConfig {
  return {
    ...billingConfig(),
    fiscalMode: "provider",
    receiptVatCode: 1,
    receiptPaymentSubject: "service",
    receiptPaymentMode: "full_payment",
    ...overrides,
  };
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

function providerRenewalPayment(
  overrides: Partial<ProviderPayment> = {},
): ProviderPayment {
  return providerPayment({
    id: "provider-renewal-1",
    status: "succeeded",
    paid: true,
    confirmationUrl: null,
    paymentMethod: null,
    ...overrides,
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

async function seedUser(id = userId, email = id + "@example.com") {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email,
    emailVerified: false,
  });
}

type SeedSubscriptionOptions = {
  userId?: string;
  planId?: string;
  amountMinor?: number;
  interval?: "month" | "year";
  intervalMonths?: number;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  status?: "incomplete" | "active" | "past_due";
  paymentMethodId?: string | null;
};

async function seedSubscription(options: SeedSubscriptionOptions = {}) {
  const now = new Date();
  const row = {
    id: randomUUID(),
    userId: options.userId ?? userId,
    planId: options.planId ?? "pro-monthly",
    status: options.status ?? "active",
    amountMinor: options.amountMinor ?? proMonthly.amountMinor,
    currency: "RUB",
    interval: options.interval ?? ("month" as const),
    intervalMonths: options.intervalMonths ?? 1,
    currentPeriodStart:
      options.currentPeriodStart ?? new Date(now.getTime() - 30 * DAY_MS),
    currentPeriodEnd:
      options.currentPeriodEnd ?? new Date(now.getTime() + DAY_MS),
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    paymentMethodId:
      options.paymentMethodId === undefined
        ? "method-1"
        : options.paymentMethodId,
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    retryCount: 0,
    isTest: false,
    createdAt: now,
    updatedAt: now,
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
    amountMinor: proMonthly.amountMinor,
    currency: "RUB",
    confirmationUrl: null,
    isTest: false,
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

async function paymentRows() {
  return db
    .select()
    .from(billingSchema.payment)
    .orderBy(desc(billingSchema.payment.createdAt));
}

async function refundRows() {
  return db
    .select()
    .from(billingSchema.refund)
    .orderBy(desc(billingSchema.refund.createdAt));
}

async function subscriptionRow(id: string) {
  const [row] = await db
    .select()
    .from(billingSchema.subscription)
    .where(eq(billingSchema.subscription.id, id));

  return row;
}

function receiptOf(input: unknown): GatewayReceipt | undefined {
  return (input as { receipt?: GatewayReceipt }).receipt;
}

function dateLabel(date: Date): string {
  return formatRuDate(date);
}

async function enableProviderMode() {
  process.env.BILLING_FISCAL_MODE = "provider";
  process.env.BILLING_RECEIPT_VAT_CODE = "1";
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
  for (const fn of Object.values(provider)) fn.mockReset();

  process.env.YOOKASSA_SHOP_ID = SHOP_ID;
  process.env.YOOKASSA_SECRET_KEY = SECRET_KEY;
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_RECEIPT_VAT_CODE;
  delete process.env.BILLING_RECEIPT_PAYMENT_SUBJECT;
  delete process.env.BILLING_RECEIPT_PAYMENT_MODE;
  process.env.BILLING_RENEWALS_ENABLED = "false";
  delete process.env.BILLING_ANNUAL_ENABLED;

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_RECEIPT_VAT_CODE;
  delete process.env.BILLING_RECEIPT_PAYMENT_SUBJECT;
  delete process.env.BILLING_RECEIPT_PAYMENT_MODE;
  delete process.env.BILLING_RENEWALS_ENABLED;
  delete process.env.BILLING_ANNUAL_ENABLED;
});

describe("the receipt builder", () => {
  const periodStart = new Date("2026-11-30T00:00:00.000Z");
  const periodEnd = new Date("2026-12-30T00:00:00.000Z");

  it("returns no receipt in the self-employed mode", () => {
    const decision = chargeReceipt({
      amountMinor: proMonthly.amountMinor,
      currency: "RUB",
      customerEmail: "ada@example.com",
      planName: "Pro",
      periodStart,
      periodEnd,
      config: providerConfig({ fiscalMode: "none" }),
    });

    expect(decision).toEqual({ kind: "none" });
  });

  it("builds a provider receipt whose item total is the amount", () => {
    const decision = chargeReceipt({
      amountMinor: proMonthly.amountMinor,
      currency: "RUB",
      customerEmail: "ada@example.com",
      planName: "Pro",
      periodStart,
      periodEnd,
      config: providerConfig(),
    });

    expect(decision).toEqual({
      kind: "receipt",
      receipt: {
        customerEmail: "ada@example.com",
        description: expect.stringContaining("Pro"),
        amountMinor: proMonthly.amountMinor,
        currency: "RUB",
        vatCode: 1,
        paymentSubject: "service",
        paymentMode: "full_payment",
      },
    });

    if (decision.kind !== "receipt") throw new Error("expected a receipt");
    expect(decision.receipt.description).toContain(dateLabel(periodStart));
    expect(decision.receipt.description).toContain(dateLabel(periodEnd));
  });

  it.each([proMonthly.amountMinor, proAnnual.amountMinor, 12_345, 1])(
    "keeps the item total exactly equal to %i minor units",
    (amountMinor) => {
      const decision = chargeReceipt({
        amountMinor,
        currency: "RUB",
        customerEmail: "ada@example.com",
        planName: "Pro",
        periodStart,
        periodEnd,
        config: providerConfig(),
      });

      if (decision.kind !== "receipt") throw new Error("expected a receipt");
      expect(decision.receipt.amountMinor).toBe(amountMinor);
      expect(formatAmountMinor(decision.receipt.amountMinor)).toBe(
        formatAmountMinor(amountMinor),
      );
    },
  );

  it("blocks a missing payer email instead of inventing a customer", () => {
    for (const customerEmail of [null, "", "   "]) {
      expect(
        chargeReceipt({
          amountMinor: proMonthly.amountMinor,
          currency: "RUB",
          customerEmail,
          planName: "Pro",
          periodStart,
          periodEnd,
          config: providerConfig(),
        }),
      ).toEqual({ kind: "blocked", reason: "missing_payer_email" });
    }
  });

  it("blocks when the tax configuration is missing", () => {
    expect(
      chargeReceipt({
        amountMinor: proMonthly.amountMinor,
        currency: "RUB",
        customerEmail: "ada@example.com",
        planName: "Pro",
        periodStart,
        periodEnd,
        config: providerConfig({ receiptVatCode: null }),
      }),
    ).toEqual({ kind: "blocked", reason: "missing_tax_config" });

    expect(
      chargeReceipt({
        amountMinor: proMonthly.amountMinor,
        currency: "RUB",
        customerEmail: "ada@example.com",
        planName: "Pro",
        periodStart,
        periodEnd,
        config: providerConfig({ receiptVatCode: 7 }),
      }),
    ).toEqual({ kind: "blocked", reason: "missing_tax_config" });
  });

  it("builds no refund receipt in the self-employed mode", () => {
    expect(
      refundReceipt({
        amountMinor: 32_666,
        currency: "RUB",
        customerEmail: "ada@example.com",
        planName: "Pro",
        periodStart,
        periodEnd,
        config: providerConfig({ fiscalMode: "none" }),
      }),
    ).toEqual({ kind: "none" });
  });

  it("builds a partial-refund receipt whose total is the refund amount", () => {
    const decision = refundReceipt({
      amountMinor: 32_666,
      currency: "RUB",
      customerEmail: "ada@example.com",
      planName: "Pro",
      periodStart,
      periodEnd,
      config: providerConfig(),
    });

    if (decision.kind !== "receipt") throw new Error("expected a receipt");

    expect(decision.receipt.amountMinor).toBe(32_666);
    expect(decision.receipt.description).toContain("Pro");
    expect(decision.receipt.description).toContain(dateLabel(periodStart));
    expect(decision.receipt.description).toContain(dateLabel(periodEnd));
  });
});

describe("checkout receipts", () => {
  it("sends no receipt when receipts are disabled", async () => {
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    const outcome = await runBillingAction(
      request(),
      form({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
      session(),
    );

    if (outcome.type !== "result") throw new Error("expected a result");
    expect(outcome.status).toBe(200);

    const [input] = provider.createInitialPayment.mock.calls[0];
    expect(receiptOf(input)).toBeUndefined();

    const [row] = await paymentRows();
    expect(row.receiptState).toBe("none");
  });

  it("sends a receipt for the frozen amount and the actual period", async () => {
    await enableProviderMode();
    provider.createInitialPayment.mockResolvedValue(providerPayment());

    const before = Date.now();
    const outcome = await runBillingAction(
      request(),
      form({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
      session(),
    );
    const after = Date.now();

    if (outcome.type !== "result") throw new Error("expected a result");
    expect(outcome.status).toBe(200);

    const [input] = provider.createInitialPayment.mock.calls[0];
    const receipt = receiptOf(input);

    expect(receipt).toMatchObject({
      customerEmail: "ada@example.com",
      amountMinor: proMonthly.amountMinor,
      currency: "RUB",
      vatCode: 1,
    });

    const [row] = await paymentRows();
    const start = row.createdAt;
    const end = addMonthsClamped(start, 1);

    expect(start.getTime()).toBeGreaterThanOrEqual(before);
    expect(start.getTime()).toBeLessThanOrEqual(after);
    expect(receipt?.description).toContain(proMonthly.name);
    expect(receipt?.description).toContain(dateLabel(start));
    expect(receipt?.description).toContain(dateLabel(end));
    expect(row.receiptState).toBe("pending");
  });

  it("sends an annual receipt for the annual period", async () => {
    process.env.BILLING_ANNUAL_ENABLED = "true";
    await enableProviderMode();
    provider.createInitialPayment.mockResolvedValue(
      providerPayment({
        amount: { value: providerAmount(proAnnual), currency: "RUB" },
      }),
    );

    await runBillingAction(
      request(),
      form({ intent: "checkout", planId: "pro-annual", consent: "yes" }),
      session(),
    );

    const [input] = provider.createInitialPayment.mock.calls[0];
    const receipt = receiptOf(input);

    expect(receipt?.amountMinor).toBe(proAnnual.amountMinor);

    const [row] = await paymentRows();
    expect(receipt?.description).toContain(
      dateLabel(addMonthsClamped(row.createdAt, 12)),
    );
  });

  it("blocks checkout with a clear message when the payer has no email", async () => {
    await enableProviderMode();

    const outcome = await runBillingAction(
      request(),
      form({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
      session(null),
    );

    if (outcome.type !== "result") throw new Error("expected a result");
    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toMatch(/адрес электронной почты/i);
    expect(outcome.data.error).toMatch(/чек/i);
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    await expect(paymentRows()).resolves.toHaveLength(0);
  });
});

describe("renewal receipts", () => {
  beforeEach(() => {
    process.env.BILLING_RENEWALS_ENABLED = "true";
  });

  it("sends no receipt when receipts are disabled", async () => {
    const now = new Date();
    const oldEnd = new Date(now.getTime() - DAY_MS);
    await seedSubscription({ currentPeriodEnd: oldEnd });
    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    await runRenewalTick(now);

    const [input] = provider.createRenewalPayment.mock.calls[0];
    expect(receiptOf(input)).toBeUndefined();

    const [row] = await paymentRows();
    expect(row.receiptState).toBe("none");
  });

  it("sends a monthly receipt for the frozen amount and the period it covers", async () => {
    await enableProviderMode();

    const now = new Date();
    const oldEnd = new Date(now.getTime() - DAY_MS);
    const nextEnd = addMonthsClamped(oldEnd, 1);
    const seeded = await seedSubscription({ currentPeriodEnd: oldEnd });

    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    const result = await runRenewalTick(now);

    expect(result.charged).toBe(1);

    const [input] = provider.createRenewalPayment.mock.calls[0];
    const receipt = receiptOf(input);

    expect(receipt).toMatchObject({
      customerEmail: "user-1@example.com",
      amountMinor: proMonthly.amountMinor,
      currency: "RUB",
      vatCode: 1,
    });
    expect(receipt?.description).toContain(proMonthly.name);
    expect(receipt?.description).toContain(dateLabel(oldEnd));
    expect(receipt?.description).toContain(dateLabel(nextEnd));

    const stored = await subscriptionRow(seeded.id);
    expect(stored.currentPeriodStart).toEqual(oldEnd);
    expect(stored.currentPeriodEnd).toEqual(nextEnd);

    const [row] = await paymentRows();
    expect(row.receiptState).toBe("sent");
  });

  it("uses the frozen annual amount and a twelve-month period", async () => {
    await enableProviderMode();

    const now = new Date();
    const oldEnd = new Date(now.getTime() - DAY_MS);
    const nextEnd = addMonthsClamped(oldEnd, 12);
    await seedSubscription({
      planId: "pro-annual",
      amountMinor: proAnnual.amountMinor,
      interval: "year",
      intervalMonths: 12,
      currentPeriodEnd: oldEnd,
    });

    provider.createRenewalPayment.mockResolvedValue(
      providerRenewalPayment({
        amount: { value: providerAmount(proAnnual), currency: "RUB" },
      }),
    );

    await runRenewalTick(now);

    const [input] = provider.createRenewalPayment.mock.calls[0];
    const receipt = receiptOf(input);

    expect((input as { amountMinor: number }).amountMinor).toBe(
      proAnnual.amountMinor,
    );
    expect(receipt?.amountMinor).toBe(proAnnual.amountMinor);
    expect(receipt?.description).toContain(dateLabel(oldEnd));
    expect(receipt?.description).toContain(dateLabel(nextEnd));
  });

  it("does not call the provider and applies dunning when the payer email is missing", async () => {
    await enableProviderMode();
    await seedUser("user-no-mail", "");
    const now = new Date();
    const seeded = await seedSubscription({
      userId: "user-no-mail",
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });

    const result = await runRenewalTick(now);

    expect(result.failed).toBe(1);
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();

    const stored = await subscriptionRow(seeded.id);
    expect(stored.status).toBe("past_due");
    expect(stored.retryCount).toBe(1);
    expect(stored.lastFailureReason).toContain("receipt");
    expect(stored.nextRetryAt).not.toBeNull();

    const [row] = await paymentRows();
    expect(row.status).toBe("failed");
    expect(row.failureReason).toContain("receipt");
    expect(row.receiptState).toBe("failed");
    expect(row.providerPaymentId).toBeNull();
  });
});

describe("refund receipts", () => {
  const periodStart = new Date("2026-11-01T00:00:00.000Z");
  const periodEnd = new Date("2026-12-01T00:00:00.000Z");
  const midPeriod = new Date("2026-11-11T00:00:00.000Z");

  async function seedRefundable() {
    const seeded = await seedSubscription({
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    });
    const paid = await seedPayment(seeded.id);

    return paid;
  }

  it("sends no receipt when receipts are disabled", async () => {
    await seedRefundable();
    provider.createRefund.mockResolvedValue(
      providerRefund({ amount: { value: "326.66", currency: "RUB" } }),
    );

    await cancelNowWithRefund(userId, "account", midPeriod);

    const [input] = provider.createRefund.mock.calls[0];
    expect(receiptOf(input)).toBeUndefined();

    const [row] = await refundRows();
    expect(row.receiptState).toBe("none");
  });

  it("sends a partial-refund receipt whose total is the refund amount", async () => {
    await enableProviderMode();
    const paid = await seedRefundable();
    provider.createRefund.mockImplementation(async (input) => {
      const sent = input as { amountMinor: number; currency: string };

      return providerRefund({
        amount: {
          value: formatAmountMinor(sent.amountMinor),
          currency: sent.currency,
        },
      });
    });

    const outcome = await cancelNowWithRefund(userId, "account", midPeriod);

    if (outcome.status !== "canceled" || !outcome.refund) {
      throw new Error("expected a refund");
    }

    const [input] = provider.createRefund.mock.calls[0];
    const receipt = receiptOf(input);

    expect(receipt).toMatchObject({
      customerEmail: "user-1@example.com",
      amountMinor: outcome.refund.amountMinor,
      currency: "RUB",
      vatCode: 1,
    });
    expect(receipt?.description).toContain(proMonthly.name);
    expect(receipt?.description).toContain(dateLabel(periodStart));
    expect(receipt?.description).toContain(dateLabel(periodEnd));
    expect(outcome.refund.amountMinor).toBeLessThan(paid.amountMinor);
  });

  it("leaves the refund pending instead of sending it without a receipt", async () => {
    await enableProviderMode();
    delete process.env.BILLING_RECEIPT_VAT_CODE;
    await seedUser("user-no-mail-refund", "");
    await seedSubscription({
      userId: "user-no-mail-refund",
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    });

    const seeded = await db
      .select()
      .from(billingSchema.subscription)
      .where(eq(billingSchema.subscription.userId, "user-no-mail-refund"));
    await seedPayment(seeded[0].id, { userId: "user-no-mail-refund" });

    const outcome = await cancelNowWithRefund(
      "user-no-mail-refund",
      "account",
      midPeriod,
    );

    if (outcome.status !== "canceled") throw new Error("expected cancellation");
    expect(outcome.refund?.status).toBe("pending");
    expect(provider.createRefund).not.toHaveBeenCalled();
  });
});

describe("startup validation", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it("refuses to start with provider receipts and no tax code", async () => {
    vi.resetModules();
    process.env.BILLING_FISCAL_MODE = "provider";
    delete process.env.BILLING_RECEIPT_VAT_CODE;

    await expect(import("../../app/lib/billing/config.server")).rejects.toThrow(
      /BILLING_RECEIPT_VAT_CODE|tax/i,
    );
  });

  it("refuses to start with an out-of-range tax code", async () => {
    vi.resetModules();
    process.env.BILLING_FISCAL_MODE = "provider";
    process.env.BILLING_RECEIPT_VAT_CODE = "7";

    await expect(import("../../app/lib/billing/config.server")).rejects.toThrow(
      /BILLING_RECEIPT_VAT_CODE|tax/i,
    );
  });

  it("refuses to start with a non-integer tax code", async () => {
    vi.resetModules();
    process.env.BILLING_FISCAL_MODE = "provider";
    process.env.BILLING_RECEIPT_VAT_CODE = "one";

    await expect(import("../../app/lib/billing/config.server")).rejects.toThrow(
      /BILLING_RECEIPT_VAT_CODE|tax/i,
    );
  });

  it("starts with a complete provider tax configuration", async () => {
    vi.resetModules();
    process.env.BILLING_FISCAL_MODE = "provider";
    process.env.BILLING_RECEIPT_VAT_CODE = "2";
    process.env.BILLING_RECEIPT_PAYMENT_SUBJECT = "service";
    process.env.BILLING_RECEIPT_PAYMENT_MODE = "full_payment";

    const module = await import("../../app/lib/billing/config.server");

    expect(module.billingConfig()).toMatchObject({
      fiscalMode: "provider",
      receiptVatCode: 2,
    });
  });

  it("warns in production that self-employed receipts are manual", async () => {
    vi.resetModules();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.NODE_ENV = "production";
    process.env.BILLING_FISCAL_MODE = "none";

    const module = await import("../../app/lib/billing/config.server");

    expect(module.billingConfig().fiscalMode).toBe("none");
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/manual|self-employed/i),
    );
  });

  it("stays quiet in development when receipts are manual", async () => {
    vi.resetModules();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.NODE_ENV = "development";
    delete process.env.BILLING_FISCAL_MODE;

    await import("../../app/lib/billing/config.server");

    expect(warn).not.toHaveBeenCalled();
  });

  it("refuses an unknown fiscal mode instead of silently disabling receipts", async () => {
    vi.resetModules();
    process.env.NODE_ENV = "test";
    process.env.BILLING_FISCAL_MODE = "prov";

    try {
      await expect(
        import("../../app/lib/billing/config.server"),
      ).rejects.toThrow(/BILLING_FISCAL_MODE/);
    } finally {
      delete process.env.BILLING_FISCAL_MODE;
    }
  });
});
