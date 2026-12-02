process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { formatRuDate } from "../../app/lib/utils/dates";

const gateway = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  createRenewalPayment: vi.fn<() => Promise<unknown>>(),
  getPayment: vi.fn<() => Promise<unknown>>(),
  createRefund: vi.fn<() => Promise<unknown>>(),
  getRefund: vi.fn<() => Promise<unknown>>(),
}));

const authApi = vi.hoisted(() => ({
  deleteUser: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...gateway };
});

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api: authApi } }));
vi.mock("../../app/lib/auth/email-events.server", () => ({
  deliverPasswordChangedEmail: vi.fn<() => Promise<void>>(async () => {}),
}));

import type { Session } from "../../app/lib/auth/auth.server";
import { runAccountAction } from "../../app/lib/auth/account.server";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";
import { recordCheckoutConsents } from "../../app/lib/billing/consent.server";
import { runBillingAction } from "../../app/lib/billing/checkout.server";
import { hasProAccess } from "../../app/lib/billing/entitlement.server";
import { settleSubscriptions } from "../../app/lib/billing/subscription.server";

const DAY_MS = 24 * 60 * 60 * 1000;
const userId = "user-1";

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
  return new Request("http://localhost/account", {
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

async function runAccount(values: Record<string, string>) {
  return runAccountAction(request(), form(values), session);
}

function resultOf(outcome: Awaited<ReturnType<typeof runBillingAction>>) {
  if (outcome.type !== "result") throw new Error("expected a result");
  return outcome;
}

function accountResultOf(
  outcome: Awaited<ReturnType<typeof runAccountAction>>,
) {
  if (outcome.type !== "result") throw new Error("expected a result");
  return outcome;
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
    currentPeriodStart: new Date(now.getTime() - 10 * DAY_MS),
    currentPeriodEnd: new Date(now.getTime() + 20 * DAY_MS),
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

async function seedConsents(subscriptionId: string) {
  await recordCheckoutConsents({
    userId,
    subscriptionId,
    amountMinor: 49_000,
    currency: "RUB",
    period: "1 месяц",
    ipAddress: "203.0.113.10",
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

async function consentRows() {
  return db
    .select()
    .from(billingSchema.consent)
    .orderBy(desc(billingSchema.consent.kind));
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
  authApi.deleteUser.mockReset();
  resetRateLimits();
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

describe("cancel at period end", () => {
  it("keeps the card and access until the period ends, then settles to canceled", async () => {
    const seeded = await seedSubscription();
    await seedConsents(seeded.id);

    const outcome = resultOf(await run({ intent: "cancel-at-period-end" }));

    expect(outcome.status).toBe(200);
    expect(outcome.data.ok).toMatch(/продления не будет/i);
    expect(outcome.data.ok).toContain(formatRuDate(seeded.currentPeriodEnd!));

    const row = await subscriptionRow();
    expect(row).toMatchObject({
      status: "active",
      cancelAtPeriodEnd: true,
      paymentMethodId: "method-1",
      cardLast4: "4242",
    });
    expect(row?.canceledAt).not.toBeNull();
    await expect(hasProAccess(userId)).resolves.toBe(true);

    for (const fn of Object.values(gateway)) {
      expect(fn).not.toHaveBeenCalled();
    }

    await settleSubscriptions(
      new Date(seeded.currentPeriodEnd!.getTime() + 1_000),
    );

    const settled = await subscriptionRow();
    expect(settled?.status).toBe("canceled");
    await expect(
      hasProAccess(
        userId,
        new Date(seeded.currentPeriodEnd!.getTime() + 1_000),
      ),
    ).resolves.toBe(false);
  });

  it("revokes the autopayment consent through the account channel only", async () => {
    const seeded = await seedSubscription();
    await seedConsents(seeded.id);

    await run({ intent: "cancel-at-period-end" });

    const consents = await consentRows();
    const autopayment = consents.find((row) => row.kind === "autopayment");
    const personalData = consents.find((row) => row.kind === "personal-data");

    expect(autopayment?.revokedAt).not.toBeNull();
    expect(autopayment?.revocationChannel).toBe("account");
    expect(personalData?.revokedAt).toBeNull();
    expect(personalData?.revocationChannel).toBeNull();
  });

  it("is harmless to repeat", async () => {
    const seeded = await seedSubscription();
    await seedConsents(seeded.id);

    const first = resultOf(await run({ intent: "cancel-at-period-end" }));
    const firstRow = await subscriptionRow();
    const second = resultOf(await run({ intent: "cancel-at-period-end" }));
    const secondRow = await subscriptionRow();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(secondRow?.cancelAtPeriodEnd).toBe(true);
    expect(secondRow?.canceledAt?.getTime()).toBe(
      firstRow?.canceledAt?.getTime(),
    );

    const consents = await consentRows();
    const revokedAutopayments = consents.filter(
      (row) => row.kind === "autopayment" && row.revokedAt !== null,
    );
    expect(revokedAutopayments).toHaveLength(1);
    expect(revokedAutopayments[0].revocationChannel).toBe("account");
  });
});

describe("remove the saved card", () => {
  it("clears the method and summary, stops renewal and makes no gateway call", async () => {
    const seeded = await seedSubscription();
    await seedConsents(seeded.id);

    const outcome = resultOf(await run({ intent: "remove-card" }));

    expect(outcome.status).toBe(200);
    expect(outcome.data.ok).toMatch(/Будущих списаний не будет/i);

    const row = await subscriptionRow();
    expect(row).toMatchObject({
      status: "active",
      cancelAtPeriodEnd: true,
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
      cardExpiryMonth: null,
      cardExpiryYear: null,
    });
    await expect(hasProAccess(userId)).resolves.toBe(true);

    for (const fn of Object.values(gateway)) {
      expect(fn).not.toHaveBeenCalled();
    }

    const consents = await consentRows();
    const autopayment = consents.find((entry) => entry.kind === "autopayment");
    expect(autopayment?.revokedAt).not.toBeNull();
    expect(autopayment?.revocationChannel).toBe("account");
  });

  it("does nothing harmful when the card was already removed", async () => {
    await seedSubscription({
      status: "canceled",
      cancelAtPeriodEnd: true,
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
      cardExpiryMonth: null,
      cardExpiryYear: null,
      canceledAt: new Date(),
    });

    const first = resultOf(await run({ intent: "remove-card" }));
    const second = resultOf(await run({ intent: "remove-card" }));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const row = await subscriptionRow();
    expect(row?.paymentMethodId).toBeNull();
    expect(row?.status).toBe("canceled");

    for (const fn of Object.values(gateway)) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe("account deletion", () => {
  it("is refused while the subscription is still entitled", async () => {
    await seedSubscription();

    const outcome = accountResultOf(
      await runAccount({ intent: "delete", confirmDelete: "yes" }),
    );

    expect(outcome.status).toBe(409);
    expect(outcome.data.error).toMatch(/Доступ Про действует до/i);
    expect(authApi.deleteUser).not.toHaveBeenCalled();

    const row = await subscriptionRow();
    expect(row?.paymentMethodId).toBe("method-1");
    expect(row?.status).toBe("active");
  });

  it("succeeds after the period ended and clears the method before the user row goes", async () => {
    const end = new Date(Date.now() - DAY_MS);
    const seeded = await seedSubscription({
      currentPeriodStart: new Date(end.getTime() - 30 * DAY_MS),
      currentPeriodEnd: end,
      cancelAtPeriodEnd: true,
      canceledAt: new Date(end.getTime() - 10 * DAY_MS),
    });
    await seedConsents(seeded.id);

    let stateWhenDeleting: unknown = null;
    authApi.deleteUser.mockImplementation(async () => {
      stateWhenDeleting = await subscriptionRow();
      return new Response(null, { status: 200 });
    });

    const outcome = await runAccount({
      intent: "delete",
      confirmDelete: "yes",
    });

    if (outcome.type !== "redirect") throw new Error("expected a redirect");
    expect(authApi.deleteUser).toHaveBeenCalledTimes(1);
    expect(stateWhenDeleting).toMatchObject({
      status: "canceled",
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
    });

    const consents = await consentRows();
    const autopayment = consents.find((row) => row.kind === "autopayment");
    expect(autopayment?.revokedAt).not.toBeNull();
    expect(autopayment?.revocationChannel).toBe("account-deletion");
  });
});
