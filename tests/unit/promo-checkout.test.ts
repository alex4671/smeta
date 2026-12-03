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
import { proAnnual, proMonthly, providerAmount } from "./billing-fixtures";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let runBillingAction: (typeof import("../../app/lib/billing/checkout.server"))["runBillingAction"];
let applyProviderPayment: (typeof import("../../app/lib/billing/activation.server"))["applyProviderPayment"];
let runRenewalTick: (typeof import("../../app/lib/billing/renewals.server"))["runRenewalTick"];
let getBillingState: (typeof import("../../app/lib/billing/subscription.server"))["getBillingState"];
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let growthSchema: typeof import("../../app/lib/db/growth-schema");

const userId = "user-1";
const PRICE = proMonthly.amountMinor;
const DISCOUNT = Math.round((PRICE * 20) / 100);
const PAYABLE = PRICE - DISCOUNT;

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

  for (const [key, value] of Object.entries(values)) formData.set(key, value);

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
  overrides: Partial<ProviderPayment> = {},
): ProviderPayment {
  return {
    id: "provider-promo-1",
    status: "pending",
    paid: false,
    test: false,
    amount: { value: providerAmount(proMonthly), currency: "RUB" },
    confirmationUrl: "https://pay.test/promo",
    paymentMethod: null,
    cancellation: null,
    createdAt: null,
    ...overrides,
  };
}

async function seedUser(id = userId) {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedPromo(
  overrides: Partial<typeof growthSchema.promoCode.$inferInsert> = {},
) {
  const id = randomUUID();
  const now = new Date();

  await db.insert(growthSchema.promoCode).values({
    id,
    code: "WINTER20",
    kind: "percent",
    percentOff: 20,
    amountOffMinor: null,
    maxUses: null,
    perUserLimit: 1,
    startsAt: null,
    endsAt: null,
    active: true,
    note: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  return id;
}

async function payments() {
  return db
    .select()
    .from(billingSchema.payment)
    .orderBy(desc(billingSchema.payment.createdAt));
}

async function redemptions() {
  return db.select().from(growthSchema.promoRedemption);
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  growthSchema = await import("../../app/lib/db/growth-schema");
  runBillingAction = (await import("../../app/lib/billing/checkout.server"))
    .runBillingAction;
  applyProviderPayment = (
    await import("../../app/lib/billing/activation.server")
  ).applyProviderPayment;
  runRenewalTick = (await import("../../app/lib/billing/renewals.server"))
    .runRenewalTick;
  getBillingState = (await import("../../app/lib/billing/subscription.server"))
    .getBillingState;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_ANNUAL_ENABLED;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  process.env.BILLING_RENEWALS_ENABLED = "false";

  provider.createInitialPayment.mockReset();
  provider.createRenewalPayment.mockReset();
  provider.getPayment.mockReset();

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(growthSchema.promoRedemption);
  await db.delete(growthSchema.promoCode);
  await db.delete(growthSchema.referral);
  await db.delete(growthSchema.referralCode);
  await db.delete(schema.user);

  await seedUser();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("promo checkout price", () => {
  it("freezes the discounted amount on the payment, both consents and the provider charge", async () => {
    await seedPromo();
    provider.createInitialPayment.mockResolvedValue(
      providerPayment({
        amount: { value: (PAYABLE / 100).toFixed(2), currency: "RUB" },
      }),
    );

    const outcome = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-monthly",
        promoCode: " winter20 ",
        consent: "yes",
      }),
    );

    expect(outcome.status).toBe(200);
    expect(provider.createInitialPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: PAYABLE, currency: "RUB" }),
    );

    const [paymentRow] = await payments();
    expect(paymentRow).toMatchObject({
      amountMinor: PAYABLE,
      currency: "RUB",
      planId: "pro-monthly",
    });
    expect(paymentRow.promoCodeId).not.toBeNull();

    const consents = await db.select().from(billingSchema.consent);
    expect(consents).toHaveLength(2);
    expect(consents.every((row) => row.amountMinor === PAYABLE)).toBe(true);

    // The subscription keeps the catalogue terms. Only the Payment and the
    // Consents freeze the discounted first period.
    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);
    expect(subscriptionRow).toMatchObject({
      planId: "pro-monthly",
      status: "incomplete",
      amountMinor: PRICE,
      intervalMonths: 1,
    });

    const [redemption] = await redemptions();
    expect(redemption).toMatchObject({
      status: "reserved",
      originalAmountMinor: PRICE,
      discountMinor: DISCOUNT,
      amountMinor: PAYABLE,
      paymentId: paymentRow.id,
    });
  });

  it("refuses an unknown, inactive or expired code before creating a payment", async () => {
    await seedPromo({ code: "OLD20", active: false });

    const unknown = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-monthly",
        promoCode: "NOPE",
        consent: "yes",
      }),
    );
    expect(unknown.status).toBe(400);
    expect(unknown.data.error).toBe("Промокод не найден.");

    const inactive = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-monthly",
        promoCode: "OLD20",
        consent: "yes",
      }),
    );
    expect(inactive.status).toBe(400);
    expect(inactive.data.error).toBe("Промокод недействителен.");

    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    await expect(payments()).resolves.toHaveLength(0);
    await expect(redemptions()).resolves.toHaveLength(0);
  });

  it("enforces the total cap against applied uses", async () => {
    await seedPromo({ maxUses: 1 });
    const otherUser = "user-2";

    await seedUser(otherUser);
    await db.insert(growthSchema.promoRedemption).values({
      id: randomUUID(),
      promoId: (await db.select().from(growthSchema.promoCode))[0].id,
      code: "WINTER20",
      userId: otherUser,
      paymentId: "paid-payment",
      status: "applied",
      originalAmountMinor: PRICE,
      discountMinor: DISCOUNT,
      amountMinor: PAYABLE,
      currency: "RUB",
      ipAddress: null,
      userAgent: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      appliedAt: new Date(),
      releasedAt: null,
    });

    const outcome = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-monthly",
        promoCode: "WINTER20",
        consent: "yes",
      }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Лимит использований промокода исчерпан.");
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
  });

  it("enforces the per-user limit against an earlier applied use", async () => {
    const promoId = await seedPromo();

    await db.insert(growthSchema.promoRedemption).values({
      id: randomUUID(),
      promoId,
      code: "WINTER20",
      userId,
      paymentId: "older-payment",
      status: "applied",
      originalAmountMinor: PRICE,
      discountMinor: DISCOUNT,
      amountMinor: PAYABLE,
      currency: "RUB",
      ipAddress: null,
      userAgent: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      appliedAt: new Date(),
      releasedAt: null,
    });

    const outcome = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-monthly",
        promoCode: "WINTER20",
        consent: "yes",
      }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Вы уже использовали этот промокод.");
  });

  it("reuses its own reservation on a double submit instead of refusing it", async () => {
    await seedPromo();
    provider.createInitialPayment.mockResolvedValue(
      providerPayment({
        amount: { value: (PAYABLE / 100).toFixed(2), currency: "RUB" },
      }),
    );
    provider.getPayment.mockResolvedValue(
      providerPayment({
        amount: { value: (PAYABLE / 100).toFixed(2), currency: "RUB" },
      }),
    );

    const first = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-monthly",
        promoCode: "WINTER20",
        consent: "yes",
      }),
    );
    const second = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-monthly",
        promoCode: "WINTER20",
        consent: "yes",
      }),
    );

    expect(first.data.confirmationUrl).toBe("https://pay.test/promo");
    expect(second.data.confirmationUrl).toBe("https://pay.test/promo");
    expect(provider.createInitialPayment).toHaveBeenCalledTimes(1);
    await expect(payments()).resolves.toHaveLength(1);
    await expect(redemptions()).resolves.toHaveLength(1);
  });
});

describe("promo activation and renewal", () => {
  it("applies the promo use on success and renews at the catalogue price", async () => {
    await seedPromo({ maxUses: 10 });
    provider.createInitialPayment.mockResolvedValue(
      providerPayment({
        amount: { value: (PAYABLE / 100).toFixed(2), currency: "RUB" },
      }),
    );

    await run({
      intent: "checkout",
      planId: "pro-monthly",
      promoCode: "WINTER20",
      consent: "yes",
    });

    const [pending] = await payments();
    const activated = await applyProviderPayment(
      pending.id,
      providerPayment({
        id: "provider-promo-1",
        status: "succeeded",
        paid: true,
        amount: { value: (PAYABLE / 100).toFixed(2), currency: "RUB" },
        paymentMethod: {
          id: "method-promo",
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

    expect(activated.status).toBe("active");

    const [redemption] = await redemptions();
    expect(redemption.status).toBe("applied");
    expect(redemption.appliedAt).toBeInstanceOf(Date);

    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);
    expect(subscriptionRow).toMatchObject({
      status: "active",
      planId: "pro-monthly",
      amountMinor: PRICE,
    });

    process.env.BILLING_RENEWALS_ENABLED = "true";
    provider.createRenewalPayment.mockResolvedValue(
      providerPayment({
        id: "provider-renewal-full",
        status: "succeeded",
        paid: true,
        amount: { value: providerAmount(proMonthly), currency: "RUB" },
        paymentMethod: {
          id: "method-promo",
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

    const result = await runRenewalTick(subscriptionRow.currentPeriodEnd!);

    expect(result.charged).toBe(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: PRICE, currency: "RUB" }),
    );

    const state = await getBillingState(userId);
    expect(state.amountMinor).toBe(PRICE);
  });

  it("freezes an annual promo and gives a twelve-month first period", async () => {
    await seedPromo({
      amountOffMinor: 100_000,
      kind: "fixed",
      percentOff: null,
    });
    const annualPayable = proAnnual.amountMinor - 100_000;

    provider.createInitialPayment.mockResolvedValue(
      providerPayment({
        amount: { value: (annualPayable / 100).toFixed(2), currency: "RUB" },
      }),
    );

    const checkout = resultOf(
      await run({
        intent: "checkout",
        planId: "pro-annual",
        promoCode: "WINTER20",
        consent: "yes",
      }),
    );
    expect(checkout.status).toBe(200);

    const [pending] = await payments();
    expect(pending.amountMinor).toBe(annualPayable);
    expect(pending.planId).toBe("pro-annual");

    const activated = await applyProviderPayment(
      pending.id,
      providerPayment({
        id: "provider-promo-1",
        status: "succeeded",
        paid: true,
        amount: { value: (annualPayable / 100).toFixed(2), currency: "RUB" },
        paymentMethod: {
          id: "method-promo",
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

    expect(activated.status).toBe("active");

    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);
    expect(subscriptionRow).toMatchObject({
      planId: "pro-annual",
      amountMinor: proAnnual.amountMinor,
      interval: "year",
      intervalMonths: 12,
    });
    expect(subscriptionRow.currentPeriodEnd!.getTime()).toBeGreaterThan(
      subscriptionRow.currentPeriodStart!.getTime(),
    );
    expect(
      subscriptionRow.currentPeriodEnd!.getUTCFullYear() -
        subscriptionRow.currentPeriodStart!.getUTCFullYear(),
    ).toBe(1);
  });

  it("keeps a paid promo use counted after its reservation window", async () => {
    await seedPromo({ maxUses: 1 });
    provider.createInitialPayment.mockResolvedValue(
      providerPayment({
        amount: { value: (PAYABLE / 100).toFixed(2), currency: "RUB" },
      }),
    );

    await run({
      intent: "checkout",
      planId: "pro-monthly",
      promoCode: "WINTER20",
      consent: "yes",
    });
    const [pending] = await payments();
    await applyProviderPayment(
      pending.id,
      providerPayment({
        id: "provider-promo-1",
        status: "succeeded",
        paid: true,
        amount: { value: (PAYABLE / 100).toFixed(2), currency: "RUB" },
        paymentMethod: {
          id: "method-promo",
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

    // A second account asking two days later still sees the code exhausted.
    await seedUser("user-3");
    const { resolvePromoForCheckout } =
      await import("../../app/lib/billing/promo.server");
    const later = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const resolution = await resolvePromoForCheckout({
      code: "WINTER20",
      userId: "user-3",
      plan: proMonthly,
      now: later,
    });

    expect(resolution).toEqual({
      ok: false,
      error: "Лимит использований промокода исчерпан.",
    });
  });
});
