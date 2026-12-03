process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signUpEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

const mail = vi.hoisted(() => ({
  sendWelcomeEmail: vi.fn<(user: unknown) => Promise<void>>(async () => {}),
}));

const provider = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  createRenewalPayment: vi.fn<() => Promise<unknown>>(),
  getPayment: vi.fn<() => Promise<unknown>>(),
  createRefund: vi.fn<() => Promise<unknown>>(),
  getRefund: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/email-events.server", () => mail);
vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...provider };
});

const session = {
  user: {
    id: "user-1",
    email: "ada@example.com",
    name: "Ada",
    emailVerified: false,
  },
  session: { token: "session-token" },
};

vi.mock("../../app/lib/auth/session.server", () => ({
  requireSession: () => session,
  requireUser: () => session.user,
}));

import { action as signupAction } from "../../app/routes/_auth.signup";
import { action as billingAction } from "../../app/routes/_app.billing._index";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";
import { proMonthly } from "./billing-fixtures";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let growthSchema: typeof import("../../app/lib/db/growth-schema");
let referralServer: typeof import("../../app/lib/growth/referral.server");

function form(values: Record<string, string>): FormData {
  const formData = new FormData();

  for (const [key, value] of Object.entries(values)) formData.set(key, value);

  return formData;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function resultData(value: unknown): Record<string, unknown> {
  return (value as { data?: Record<string, unknown> }).data ?? {};
}

function resultStatus(value: unknown): number {
  return (value as { init?: { status?: number } }).init?.status ?? 200;
}

async function seedUser(id = session.user.id) {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedPromo() {
  const now = new Date();

  await db.insert(growthSchema.promoCode).values({
    id: randomUUID(),
    code: "WINTER20",
    kind: "percent",
    percentOff: 20,
    amountOffMinor: null,
    maxUses: 10,
    perUserLimit: 1,
    startsAt: null,
    endsAt: null,
    active: true,
    note: null,
    createdAt: now,
    updatedAt: now,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  growthSchema = await import("../../app/lib/db/growth-schema");
  referralServer = await import("../../app/lib/growth/referral.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_ANNUAL_ENABLED;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;

  resetRateLimits();
  api.signUpEmail.mockReset();
  mail.sendWelcomeEmail.mockClear();
  provider.createInitialPayment.mockReset();

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(growthSchema.referral);
  await db.delete(growthSchema.referralCode);
  await db.delete(growthSchema.promoRedemption);
  await db.delete(growthSchema.promoCode);
  await db.delete(schema.user);
});

describe("signup route with a referral link", () => {
  it("records the referral after the account is created", async () => {
    const refereeId = "referee-1";
    await seedUser("referrer");
    const code = (await referralServer.getOrCreateReferralCode("referrer"))
      .code;

    await seedUser(refereeId);
    api.signUpEmail.mockResolvedValue(
      json({
        token: "session-token",
        user: {
          id: refereeId,
          name: "Борис",
          email: refereeId + "@example.com",
        },
      }),
    );

    try {
      await signupAction({
        request: new Request("http://localhost/signup?ref=" + code, {
          method: "POST",
          headers: {
            "user-agent": "vitest",
            "x-forwarded-for": "203.0.113.77",
          },
          body: form({
            name: "Борис",
            email: refereeId + "@example.com",
            password: "password123",
            consent: "yes",
            ref: code,
          }),
        }),
        context: {},
      } as never);
    } catch (error) {
      if (!(error instanceof Response)) throw error;
    }

    const [row] = await db.select().from(growthSchema.referral);
    expect(row).toMatchObject({
      referrerUserId: "referrer",
      refereeUserId: refereeId,
      code,
      status: "pending",
      signupIp: "203.0.113.77",
      signupUserAgent: "vitest",
    });
  });
});

describe("billing route with a promo code", () => {
  it("returns the discounted confirmation through the route action", async () => {
    await seedUser();
    await seedPromo();

    const payable =
      proMonthly.amountMinor - Math.round((proMonthly.amountMinor * 20) / 100);
    provider.createInitialPayment.mockResolvedValue({
      id: "provider-route-promo",
      status: "pending",
      paid: false,
      test: false,
      amount: { value: (payable / 100).toFixed(2), currency: "RUB" },
      confirmationUrl: "https://pay.test/route-promo",
      paymentMethod: null,
      cancellation: null,
      createdAt: null,
    });

    const result = await billingAction({
      request: new Request("http://localhost/billing", {
        method: "POST",
        headers: {
          "user-agent": "vitest",
          "x-forwarded-for": "203.0.113.10",
        },
        body: form({
          intent: "checkout",
          planId: "pro-monthly",
          promoCode: "winter20",
          consent: "yes",
        }),
      }),
      context: {},
    } as never);

    expect(resultData(result)).toMatchObject({
      confirmationUrl: "https://pay.test/route-promo",
    });
    expect(provider.createInitialPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: payable, currency: "RUB" }),
    );

    const [paymentRow] = await db.select().from(billingSchema.payment);
    expect(paymentRow.amountMinor).toBe(payable);
    expect(paymentRow.planId).toBe("pro-monthly");
  });

  it("returns the promo refusal through the route action", async () => {
    await seedUser();

    const result = await billingAction({
      request: new Request("http://localhost/billing", {
        method: "POST",
        headers: {
          "user-agent": "vitest",
          "x-forwarded-for": "203.0.113.10",
        },
        body: form({
          intent: "checkout",
          planId: "pro-monthly",
          promoCode: "MISSING",
          consent: "yes",
        }),
      }),
      context: {},
    } as never);

    expect(resultStatus(result)).toBe(400);
    expect(resultData(result)).toMatchObject({
      error: "Промокод не найден.",
    });
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
  });
});
