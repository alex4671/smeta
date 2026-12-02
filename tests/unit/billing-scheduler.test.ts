process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const MONTH_MS = 30 * 24 * HOUR_MS;

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let ensureBillingScheduler: (typeof import("../../app/lib/billing/scheduler.server"))["ensureBillingScheduler"];
let stopBillingScheduler: (typeof import("../../app/lib/billing/scheduler.server"))["stopBillingScheduler"];
let billingSchedulerStatus: (typeof import("../../app/lib/billing/scheduler.server"))["billingSchedulerStatus"];
let countOverdueRenewals: (typeof import("../../app/lib/billing/scheduler.server"))["countOverdueRenewals"];
let healthLoader: () => Response;

const userId = "user-1";

async function seedUser(id = userId) {
  await db.insert(schema.user).values({
    id,
    name: id,
    email: id + "@example.com",
    emailVerified: false,
  });
}

type SeedOptions = {
  userId?: string;
  status?: "active" | "past_due" | "suspended" | "canceled";
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  paymentMethodId?: string | null;
  isTest?: boolean;
};

async function seedSubscription(options: SeedOptions = {}) {
  const now = new Date();
  const end = options.currentPeriodEnd ?? new Date(now.getTime() + MONTH_MS);

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId: options.userId ?? userId,
    planId: "pro-monthly",
    status: options.status ?? "active",
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(end.getTime() - MONTH_MS),
    currentPeriodEnd: end,
    periodIndex: 0,
    cancelAtPeriodEnd: options.cancelAtPeriodEnd ?? false,
    paymentMethodId:
      options.paymentMethodId === undefined
        ? "method-1"
        : options.paymentMethodId,
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    retryCount: 0,
    isTest: options.isTest ?? false,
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

  const scheduler = await import("../../app/lib/billing/scheduler.server");

  ensureBillingScheduler = scheduler.ensureBillingScheduler;
  stopBillingScheduler = scheduler.stopBillingScheduler;
  billingSchedulerStatus = scheduler.billingSchedulerStatus;
  countOverdueRenewals = scheduler.countOverdueRenewals;

  healthLoader = (await import("../../app/routes/api.health")).loader;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  process.env.BILLING_RENEWALS_ENABLED = "false";
  delete process.env.BILLING_RENEWAL_INTERVAL_MS;
  delete process.env.BILLING_ENTITLEMENT_GRACE_MINUTES;

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

afterEach(() => {
  stopBillingScheduler();
  vi.useRealTimers();
});

describe("scheduler lifecycle", () => {
  it("starts one clock and reports it as running", () => {
    ensureBillingScheduler();

    expect(billingSchedulerStatus()).toMatchObject({
      running: true,
      intervalMs: 300_000,
      lastTickAt: null,
      lastTickFailedAt: null,
      stale: false,
    });
  });

  it("does not start a second interval", () => {
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    ensureBillingScheduler();
    ensureBillingScheduler();

    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
  });

  it("marks the clock stale after two intervals without a tick", () => {
    ensureBillingScheduler();

    const status = billingSchedulerStatus();
    const startedAt = new Date(status.startedAt!);

    expect(
      billingSchedulerStatus(
        new Date(startedAt.getTime() + 2 * status.intervalMs! + 1),
      ).stale,
    ).toBe(true);
  });

  it("records a heartbeat when the interval fires", async () => {
    vi.useFakeTimers();
    ensureBillingScheduler();

    expect(billingSchedulerStatus().lastTickAt).toBeNull();

    await vi.advanceTimersByTimeAsync(300_000);

    expect(billingSchedulerStatus().lastTickAt).not.toBeNull();
    expect(billingSchedulerStatus().lastTickFailedAt).toBeNull();
  });

  it("stops ticking once stopped", async () => {
    vi.useFakeTimers();
    ensureBillingScheduler();

    await vi.advanceTimersByTimeAsync(300_000);

    const heartbeat = billingSchedulerStatus().lastTickAt;

    stopBillingScheduler();

    expect(billingSchedulerStatus().running).toBe(false);

    await vi.advanceTimersByTimeAsync(300_000);

    expect(billingSchedulerStatus().lastTickAt).toBe(heartbeat);
  });
});

describe("overdue renewals", () => {
  it("counts an active renewable row past its end plus the grace", async () => {
    await seedSubscription({
      currentPeriodEnd: new Date(Date.now() - 60 * MINUTE_MS),
    });

    await expect(
      countOverdueRenewals(new Date(), 30 * MINUTE_MS),
    ).resolves.toBe(1);
    await expect(countOverdueRenewals(new Date(), 24 * HOUR_MS)).resolves.toBe(
      0,
    );
  });

  it("ignores cancelling, test, method-less and already-dunning rows", async () => {
    const end = new Date(Date.now() - 60 * MINUTE_MS);

    for (const [id, options] of [
      ["user-cancelling", { cancelAtPeriodEnd: true }],
      ["user-test", { isTest: true }],
      ["user-no-method", { paymentMethodId: null }],
      ["user-past-due", { status: "past_due" as const }],
    ] as const) {
      await seedUser(id);
      await seedSubscription({ userId: id, currentPeriodEnd: end, ...options });
    }

    await expect(countOverdueRenewals(new Date(), 0)).resolves.toBe(0);
  });
});

describe("health probe", () => {
  it("exposes the billing heartbeat without failing readiness", async () => {
    ensureBillingScheduler();

    const response = healthLoader();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      billing: { running: true, intervalMs: 300_000, stale: false },
    });
  });
});
