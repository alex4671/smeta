process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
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

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let runBillingAction: (typeof import("../../app/lib/billing/checkout.server"))["runBillingAction"];
let runRenewalTick: (typeof import("../../app/lib/billing/renewals.server"))["runRenewalTick"];
let formatAmountMinor: (typeof import("../../app/lib/billing/plans.server"))["formatAmountMinor"];
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");

const userId = "user-1";
const PERIOD_END = new Date("2026-12-15T12:00:00.000Z");
const TEAM_AMOUNT = 299_000;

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

function providerPayment(
  id: string,
  amountMinor = TEAM_AMOUNT,
): ProviderPayment {
  return {
    id,
    status: "succeeded",
    paid: true,
    test: false,
    amount: { value: formatAmountMinor(amountMinor), currency: "RUB" },
    confirmationUrl: null,
    paymentMethod: {
      id: "method-team",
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

async function seedUser() {
  await db.insert(schema.user).values({
    id: userId,
    name: "Ada",
    email: userId + "@example.com",
    emailVerified: false,
  });
}

async function seedActivePro() {
  const now = new Date();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: "active",
    amountMinor: 149_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(
      PERIOD_END.getTime() - 30 * 24 * 60 * 60 * 1000,
    ),
    currentPeriodEnd: PERIOD_END,
    paymentMethodId: "method-pro",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    createdAt: now,
    updatedAt: now,
  });
}

async function subscriptionRow() {
  const [row] = await db.select().from(billingSchema.subscription);
  return row;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  runBillingAction = (await import("../../app/lib/billing/checkout.server"))
    .runBillingAction;
  runRenewalTick = (await import("../../app/lib/billing/renewals.server"))
    .runRenewalTick;
  formatAmountMinor = (await import("../../app/lib/billing/plans.server"))
    .formatAmountMinor;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_ANNUAL_ENABLED;
  process.env.BILLING_RENEWALS_ENABLED = "true";
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;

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
  await seedActivePro();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("next-period plan change", () => {
  it("records the next plan without charging anything today", async () => {
    const outcome = resultOf(
      await run({ intent: "schedule-plan-change", planId: "team-monthly" }),
    );

    expect(outcome.status).toBe(200);
    expect(outcome.data.ok).toMatch(/следующ/i);

    expect(await subscriptionRow()).toMatchObject({
      planId: "pro-monthly",
      amountMinor: 149_000,
      pendingPlanId: "team-monthly",
    });
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();
  });

  it("refuses an unknown plan and leaves the row unchanged", async () => {
    const outcome = resultOf(
      await run({ intent: "schedule-plan-change", planId: "pro-lifetime" }),
    );

    expect(outcome.status).toBe(400);
    expect((await subscriptionRow()).pendingPlanId).toBeNull();
  });

  it("clears a scheduled plan change", async () => {
    await run({ intent: "schedule-plan-change", planId: "team-monthly" });

    const outcome = resultOf(await run({ intent: "clear-plan-change" }));

    expect(outcome.status).toBe(200);
    expect((await subscriptionRow()).pendingPlanId).toBeNull();
  });

  it("still refuses a new checkout while the subscription is active", async () => {
    const outcome = resultOf(
      await run({ intent: "checkout", planId: "team-monthly", consent: "yes" }),
    );

    expect(outcome.status).toBe(400);
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
  });
});

describe("renewal at the scheduled plan", () => {
  it("charges the next plan's price and applies it to the subscription", async () => {
    await run({ intent: "schedule-plan-change", planId: "team-monthly" });
    provider.createRenewalPayment.mockResolvedValue(
      providerPayment("provider-team-renewal"),
    );

    const result = await runRenewalTick(PERIOD_END);

    expect(result.charged).toBe(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amountMinor: TEAM_AMOUNT,
        currency: "RUB",
        paymentMethodId: "method-pro",
      }),
    );

    expect(await subscriptionRow()).toMatchObject({
      planId: "team-monthly",
      amountMinor: TEAM_AMOUNT,
      interval: "month",
      intervalMonths: 1,
      pendingPlanId: null,
    });

    const [payment] = await db
      .select()
      .from(billingSchema.payment)
      .where(eq(billingSchema.payment.kind, "renewal"));

    expect(payment).toMatchObject({
      kind: "renewal",
      status: "succeeded",
      amountMinor: TEAM_AMOUNT,
      periodIndex: 1,
    });
  });
});
