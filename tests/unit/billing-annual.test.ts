process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { desc } from "drizzle-orm";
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
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";

import {
  businessAnnual,
  businessMonthly,
  formatPlanPrice,
  proAnnual,
  proMonthly,
  providerAmount,
} from "./billing-fixtures";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let runBillingAction: (typeof import("../../app/lib/billing/checkout.server"))["runBillingAction"];
let applyProviderPayment: (typeof import("../../app/lib/billing/activation.server"))["applyProviderPayment"];
let getBillingState: (typeof import("../../app/lib/billing/subscription.server"))["getBillingState"];
let runRenewalTick: (typeof import("../../app/lib/billing/renewals.server"))["runRenewalTick"];
let addMonthsClamped: (typeof import("../../app/lib/billing/plans.server"))["addMonthsClamped"];
let planOffers: (typeof import("../../app/lib/billing/plans.server"))["planOffers"];
let billingConfig: (typeof import("../../app/lib/billing/config.server"))["billingConfig"];
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");

const userId = "user-1";
const ANNUAL_AMOUNT_MINOR = proAnnual.amountMinor;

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

async function run(values: Record<string, string>) {
  return runBillingAction(request(), form(values), session);
}

function resultOf(outcome: Awaited<ReturnType<typeof runBillingAction>>) {
  if (outcome.type !== "result") throw new Error("expected a result");
  return outcome;
}

/** A succeeded annual initial payment with a saved card. */
function annualProviderPayment(
  overrides: Partial<ProviderPayment> = {},
): ProviderPayment {
  return {
    id: "provider-annual-1",
    status: "succeeded",
    paid: true,
    test: false,
    amount: { value: providerAmount(proAnnual), currency: "RUB" },
    confirmationUrl: null,
    paymentMethod: {
      id: "method-annual",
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

async function seedUser() {
  await db.insert(schema.user).values({
    id: userId,
    name: "Ada",
    email: userId + "@example.com",
    emailVerified: false,
  });
}

async function subscriptions() {
  return db
    .select()
    .from(billingSchema.subscription)
    .orderBy(desc(billingSchema.subscription.createdAt));
}

async function payments() {
  return db
    .select()
    .from(billingSchema.payment)
    .orderBy(desc(billingSchema.payment.createdAt));
}

async function seedIncompleteAnnual() {
  const now = new Date();
  const subscriptionId = randomUUID();
  const paymentId = randomUUID();

  await db.insert(billingSchema.subscription).values({
    id: subscriptionId,
    userId,
    planId: "pro-annual",
    status: "incomplete",
    amountMinor: ANNUAL_AMOUNT_MINOR,
    currency: "RUB",
    interval: "year",
    intervalMonths: 12,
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
    userId,
    subscriptionId,
    kind: "initial",
    periodIndex: 0,
    attempt: 1,
    providerPaymentId: null,
    idempotencyKey: "checkout:" + paymentId,
    status: "pending",
    amountMinor: ANNUAL_AMOUNT_MINOR,
    currency: "RUB",
    confirmationUrl: "https://pay.test/annual",
    isTest: false,
    receiptState: "none",
    createdAt: now,
    updatedAt: now,
    settledAt: null,
  });

  return { subscriptionId, paymentId };
}

async function seedActiveAnnual({
  currentPeriodEnd,
}: {
  currentPeriodEnd: Date;
}) {
  const now = new Date();
  const subscriptionId = randomUUID();

  await db.insert(billingSchema.subscription).values({
    id: subscriptionId,
    userId,
    planId: "pro-annual",
    status: "active",
    amountMinor: ANNUAL_AMOUNT_MINOR,
    currency: "RUB",
    interval: "year",
    intervalMonths: 12,
    currentPeriodStart: addMonthsClamped(currentPeriodEnd, -12),
    currentPeriodEnd,
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    paymentMethodId: "method-annual",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    retryCount: 0,
    isTest: false,
    createdAt: now,
    updatedAt: now,
  });

  return subscriptionId;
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
  getBillingState = (await import("../../app/lib/billing/subscription.server"))
    .getBillingState;
  runRenewalTick = (await import("../../app/lib/billing/renewals.server"))
    .runRenewalTick;

  const plans = await import("../../app/lib/billing/plans.server");
  addMonthsClamped = plans.addMonthsClamped;
  planOffers = plans.planOffers;

  billingConfig = (await import("../../app/lib/billing/config.server"))
    .billingConfig;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_ANNUAL_ENABLED;
  process.env.BILLING_RENEWALS_ENABLED = "false";
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  delete process.env.BILLING_RETRY_DELAYS_HOURS;

  provider.createInitialPayment.mockReset();
  provider.createRenewalPayment.mockReset();
  provider.getPayment.mockReset();

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("annual offer visibility", () => {
  it("offers the annual plan by default and hides it when switched off", () => {
    expect(
      planOffers({ annualEnabled: billingConfig().annualEnabled }).map(
        (offer) => offer.planId,
      ),
    ).toEqual([
      "pro-monthly",
      "pro-annual",
      "business-monthly",
      "business-annual",
    ]);

    process.env.BILLING_ANNUAL_ENABLED = "false";

    expect(
      planOffers({ annualEnabled: billingConfig().annualEnabled }).map(
        (offer) => offer.planId,
      ),
    ).toEqual(["pro-monthly", "business-monthly"]);
  });

  it("passes serialisable price and interval labels from the server catalogue", () => {
    const offers = planOffers({ annualEnabled: true });

    expect(offers).toEqual([
      {
        planId: "pro-monthly",
        name: "Про",
        amountMinor: proMonthly.amountMinor,
        currency: "RUB",
        interval: "month",
        intervalMonths: 1,
        priceLabel: formatPlanPrice(proMonthly),
        intervalLabel: "1 месяц",
      },
      {
        planId: "pro-annual",
        name: "Про",
        amountMinor: proAnnual.amountMinor,
        currency: "RUB",
        interval: "year",
        intervalMonths: 12,
        priceLabel: formatPlanPrice(proAnnual),
        intervalLabel: "12 месяцев",
      },
      {
        planId: "business-monthly",
        name: "Бизнес",
        amountMinor: businessMonthly.amountMinor,
        currency: "RUB",
        interval: "month",
        intervalMonths: 1,
        priceLabel: formatPlanPrice(businessMonthly),
        intervalLabel: "1 месяц",
      },
      {
        planId: "business-annual",
        name: "Бизнес",
        amountMinor: businessAnnual.amountMinor,
        currency: "RUB",
        interval: "year",
        intervalMonths: 12,
        priceLabel: formatPlanPrice(businessAnnual),
        intervalLabel: "12 месяцев",
      },
    ]);
    expect(JSON.parse(JSON.stringify(offers))).toEqual(offers);
  });
});

describe("annual checkout", () => {
  it("refuses a direct annual submit while the switch is off", async () => {
    process.env.BILLING_ANNUAL_ENABLED = "false";

    const outcome = resultOf(
      await run({ intent: "checkout", planId: "pro-annual", consent: "yes" }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toMatch(/недоступен/i);
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    await expect(payments()).resolves.toHaveLength(0);
    await expect(subscriptions()).resolves.toHaveLength(0);
  });

  it("sells annual when enabled and freezes the amount and twelve-month period", async () => {
    process.env.BILLING_ANNUAL_ENABLED = "true";
    provider.createInitialPayment.mockResolvedValue(annualProviderPayment());

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-31T10:15:30.000Z"));

    const outcome = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-annual",
        amountMinor: "1",
        amount: "0.01",
        consent: "yes",
      }),
    );

    expect(outcome.status).toBe(200);
    expect(outcome.data.ok).toMatch(/Про активирован/);

    // The client amount is ignored; the catalogue price is what is charged.
    expect(provider.createInitialPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amountMinor: ANNUAL_AMOUNT_MINOR,
        currency: "RUB",
      }),
    );

    const [subscription] = await subscriptions();

    expect(subscription).toMatchObject({
      planId: "pro-annual",
      status: "active",
      amountMinor: ANNUAL_AMOUNT_MINOR,
      currency: "RUB",
      interval: "year",
      intervalMonths: 12,
    });
    expect(subscription.currentPeriodStart!.toISOString()).toBe(
      "2026-01-31T10:15:30.000Z",
    );
    expect(subscription.currentPeriodEnd!.toISOString()).toBe(
      "2027-01-31T10:15:30.000Z",
    );

    const [row] = await payments();

    expect(row).toMatchObject({
      kind: "initial",
      status: "succeeded",
      amountMinor: ANNUAL_AMOUNT_MINOR,
      currency: "RUB",
    });
  });

  it("clamps a leap-day annual period to February 28 of the next year", async () => {
    const { paymentId } = await seedIncompleteAnnual();

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2028-02-29T12:00:00.000Z"));

    const outcome = await applyProviderPayment(
      paymentId,
      annualProviderPayment({ id: "provider-leap" }),
    );

    expect(outcome.status).toBe("active");

    const [subscription] = await subscriptions();

    expect(subscription.currentPeriodStart!.toISOString()).toBe(
      "2028-02-29T12:00:00.000Z",
    );
    expect(subscription.currentPeriodEnd!.toISOString()).toBe(
      "2029-02-28T12:00:00.000Z",
    );
  });
});

describe("annual period arithmetic", () => {
  it("keeps a 31st on the same day twelve months later", () => {
    expect(
      addMonthsClamped(new Date("2026-01-31T08:00:00.000Z"), 12).toISOString(),
    ).toBe("2027-01-31T08:00:00.000Z");
    expect(
      addMonthsClamped(new Date("2026-08-31T08:00:00.000Z"), 12).toISOString(),
    ).toBe("2027-08-31T08:00:00.000Z");
  });

  it("clamps a leap day twelve months forward", () => {
    expect(
      addMonthsClamped(new Date("2028-02-29T08:00:00.000Z"), 12).toISOString(),
    ).toBe("2029-02-28T08:00:00.000Z");
  });

  it("never produces a date in the following month", () => {
    const end = addMonthsClamped(new Date("2026-03-31T00:00:00.000Z"), 12);

    expect(end.toISOString().slice(0, 7)).toBe("2027-03");
    expect(end.getUTCDate()).toBe(31);
  });
});

describe("annual renewal", () => {
  it("charges the frozen annual amount and advances twelve months", async () => {
    process.env.BILLING_RENEWALS_ENABLED = "true";

    const periodEnd = new Date("2026-11-30T09:00:00.000Z");
    await seedActiveAnnual({ currentPeriodEnd: periodEnd });

    provider.createRenewalPayment.mockResolvedValue(
      annualProviderPayment({ id: "provider-renewal-annual" }),
    );

    const result = await runRenewalTick(periodEnd);

    expect(result.charged).toBe(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amountMinor: ANNUAL_AMOUNT_MINOR,
        currency: "RUB",
        paymentMethodId: "method-annual",
      }),
    );

    const [subscription] = await subscriptions();

    expect(subscription.periodIndex).toBe(1);
    expect(subscription.amountMinor).toBe(ANNUAL_AMOUNT_MINOR);
    expect(subscription.currentPeriodStart!.toISOString()).toBe(
      "2026-11-30T09:00:00.000Z",
    );
    expect(subscription.currentPeriodEnd!.toISOString()).toBe(
      "2027-11-30T09:00:00.000Z",
    );

    const [payment] = await payments();

    expect(payment).toMatchObject({
      kind: "renewal",
      periodIndex: 1,
      status: "succeeded",
      amountMinor: ANNUAL_AMOUNT_MINOR,
      currency: "RUB",
    });
  });
});

describe("annual page view", () => {
  it("shows the annual renewal date and annual price, not a monthly one", async () => {
    const periodEnd = new Date("2027-03-31T12:00:00.000Z");
    await seedActiveAnnual({ currentPeriodEnd: periodEnd });

    const state = await getBillingState(
      userId,
      new Date("2026-12-01T00:00:00.000Z"),
    );

    expect(state.plan).toMatchObject({
      id: "pro-annual",
      amountMinor: ANNUAL_AMOUNT_MINOR,
      interval: "year",
      intervalMonths: 12,
      priceLabel: formatPlanPrice(proAnnual),
      intervalLabel: "12 месяцев",
    });
    expect(state.nextChargeAt).toBe(periodEnd.toISOString());
    expect(state.currentPeriodEnd).toBe(periodEnd.toISOString());
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});
