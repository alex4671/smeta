process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SubscriptionStatus } from "../../app/lib/db/billing-schema";

const DAY_MS = 24 * 60 * 60 * 1000;

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let settleSubscriptions: (typeof import("../../app/lib/billing/subscription.server"))["settleSubscriptions"];
let getBillingState: (typeof import("../../app/lib/billing/subscription.server"))["getBillingState"];
let settlementDecision: (typeof import("../../app/lib/billing/subscription.server"))["settlementDecision"];
let hasProAccess: (typeof import("../../app/lib/billing/entitlement.server"))["hasProAccess"];
let runBillingTick: (typeof import("../../app/lib/billing/scheduler.server"))["runBillingTick"];

const now = new Date("2026-01-15T12:00:00.000Z");
const observer = "user-observer";

async function seedUser(id: string) {
  await db.insert(schema.user).values({
    id,
    name: id,
    email: id + "@example.com",
    emailVerified: false,
  });
}

type SeedOptions = {
  userId?: string;
  status?: SubscriptionStatus;
  currentPeriodEnd?: Date | null;
  cancelAtPeriodEnd?: boolean;
  paymentMethodId?: string | null;
  retryCount?: number;
  nextRetryAt?: Date | null;
  isTest?: boolean;
};

async function seedSubscription(options: SeedOptions = {}): Promise<string> {
  const id = randomUUID();
  const end =
    options.currentPeriodEnd === undefined
      ? new Date(now.getTime() + DAY_MS)
      : options.currentPeriodEnd;
  const hasMethod = options.paymentMethodId !== null;

  await db.insert(billingSchema.subscription).values({
    id,
    userId: options.userId ?? "user-1",
    planId: "pro-monthly",
    status: options.status ?? "active",
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart:
      end === null ? null : new Date(end.getTime() - 30 * DAY_MS),
    currentPeriodEnd: end,
    periodIndex: 0,
    cancelAtPeriodEnd: options.cancelAtPeriodEnd ?? false,
    paymentMethodId: hasMethod ? "method-1" : null,
    cardLast4: hasMethod ? "4242" : null,
    cardBrand: hasMethod ? "Visa" : null,
    cardExpiryMonth: hasMethod ? 12 : null,
    cardExpiryYear: hasMethod ? 2030 : null,
    retryCount: options.retryCount ?? 0,
    nextRetryAt: options.nextRetryAt ?? null,
    lastFailureReason: null,
    isTest: options.isTest ?? false,
    createdAt: new Date(now.getTime() - 40 * DAY_MS),
    updatedAt: new Date(now.getTime() - 10 * DAY_MS),
  });

  return id;
}

async function rowFor(id: string) {
  const [row] = await db
    .select()
    .from(billingSchema.subscription)
    .where(eq(billingSchema.subscription.id, id));

  return row;
}

async function resetBilling() {
  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);
}

type Scenario = {
  name: string;
  seed: SeedOptions;
  decision: "settle_cancelled" | "settle_suspended" | "none";
  status: SubscriptionStatus;
};

const scenarios: Scenario[] = [
  {
    name: "cancelling at the exact period end",
    seed: { cancelAtPeriodEnd: true, currentPeriodEnd: now },
    decision: "settle_cancelled",
    status: "canceled",
  },
  {
    name: "cancelling after the period end",
    seed: {
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(now.getTime() - 1000),
    },
    decision: "settle_cancelled",
    status: "canceled",
  },
  {
    name: "cancelling one second before the period end",
    seed: {
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(now.getTime() + 1000),
    },
    decision: "none",
    status: "active",
  },
  {
    name: "active and renewing past its period end",
    seed: { currentPeriodEnd: new Date(now.getTime() - DAY_MS) },
    decision: "none",
    status: "active",
  },
  {
    name: "past due at the exact dunning window end",
    seed: {
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - 7 * DAY_MS),
    },
    decision: "settle_suspended",
    status: "suspended",
  },
  {
    name: "past due one millisecond inside the window",
    seed: {
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - 7 * DAY_MS + 1),
    },
    decision: "none",
    status: "past_due",
  },
  {
    name: "past due after the window",
    seed: {
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - 8 * DAY_MS),
    },
    decision: "settle_suspended",
    status: "suspended",
  },
  {
    name: "suspended",
    seed: {
      status: "suspended",
      currentPeriodEnd: new Date(now.getTime() - 30 * DAY_MS),
    },
    decision: "none",
    status: "suspended",
  },
  {
    name: "canceled",
    seed: {
      status: "canceled",
      currentPeriodEnd: new Date(now.getTime() - 30 * DAY_MS),
    },
    decision: "none",
    status: "canceled",
  },
  {
    name: "rebind required",
    seed: {
      status: "rebind_required",
      paymentMethodId: null,
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    },
    decision: "none",
    status: "rebind_required",
  },
  {
    name: "incomplete",
    seed: {
      status: "incomplete",
      paymentMethodId: null,
      currentPeriodEnd: null,
    },
    decision: "none",
    status: "incomplete",
  },
];

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");

  const subscriptionModule =
    await import("../../app/lib/billing/subscription.server");

  settleSubscriptions = subscriptionModule.settleSubscriptions;
  getBillingState = subscriptionModule.getBillingState;
  settlementDecision = subscriptionModule.settlementDecision;

  hasProAccess = (await import("../../app/lib/billing/entitlement.server"))
    .hasProAccess;
  runBillingTick = (await import("../../app/lib/billing/scheduler.server"))
    .runBillingTick;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  process.env.BILLING_RENEWALS_ENABLED = "false";
  delete process.env.BILLING_DUNNING_DAYS;
  delete process.env.BILLING_RETRY_DELAYS_HOURS;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  delete process.env.BILLING_ENTITLEMENT_GRACE_MINUTES;
  delete process.env.BILLING_FISCAL_MODE;

  await resetBilling();
  await seedUser(observer);
});

afterEach(() => {
  delete process.env.BILLING_RENEWALS_ENABLED;
  delete process.env.BILLING_DUNNING_DAYS;
  delete process.env.BILLING_RETRY_DELAYS_HOURS;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  delete process.env.BILLING_ENTITLEMENT_GRACE_MINUTES;
  delete process.env.BILLING_FISCAL_MODE;
});

async function seedScenarios(): Promise<Array<{ name: string; id: string }>> {
  const ids: Array<{ name: string; id: string }> = [];

  for (const [index, scenario] of scenarios.entries()) {
    const userId = "user-" + index;

    await seedUser(userId);
    ids.push({
      name: scenario.name,
      id: await seedSubscription({ ...scenario.seed, userId }),
    });
  }

  return ids;
}

async function snapshot(
  seeded: Array<{ name: string; id: string }>,
): Promise<Array<Record<string, unknown>>> {
  const result: Array<Record<string, unknown>> = [];

  for (const entry of seeded) {
    const row = await rowFor(entry.id);

    result.push({
      name: entry.name,
      status: row.status,
      cancelAtPeriodEnd: row.cancelAtPeriodEnd,
      nextRetryAt: row.nextRetryAt?.toISOString() ?? null,
      canceledAt: row.canceledAt?.toISOString() ?? null,
    });
  }

  return result;
}

describe("settlement", () => {
  it("settles exactly the rows the pure decision names", async () => {
    const seeded: Array<{ scenario: Scenario; id: string }> = [];

    for (const [index, scenario] of scenarios.entries()) {
      const userId = "user-" + index;

      await seedUser(userId);
      seeded.push({
        scenario,
        id: await seedSubscription({ ...scenario.seed, userId }),
      });
    }

    const decisions: string[] = [];

    for (const entry of seeded) {
      const row = await rowFor(entry.id);
      const decision = settlementDecision(row, now, 7);

      expect(decision.kind).toBe(entry.scenario.decision);
      decisions.push(decision.kind);
    }

    const settled = await settleSubscriptions(now);

    expect(settled).toBe(decisions.filter((kind) => kind !== "none").length);

    for (const entry of seeded) {
      const row = await rowFor(entry.id);

      expect(row.status).toBe(entry.scenario.status);
      expect(row.nextRetryAt).toBeNull();
    }
  });

  it("forgets the stored method when a cancelling period ends", async () => {
    await seedUser("user-cancel");
    const id = await seedSubscription({
      userId: "user-cancel",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(now.getTime() - 1),
      paymentMethodId: "method-live",
    });

    await settleSubscriptions(now);

    const row = await rowFor(id);
    expect(row.status).toBe("canceled");
    expect(row.paymentMethodId).toBeNull();
    expect(row.cardLast4).toBeNull();
    expect(row.cardBrand).toBeNull();
    expect(row.cardExpiryMonth).toBeNull();
    expect(row.cardExpiryYear).toBeNull();
  });

  it("settles the same rows lazily from a page read and from the billing tick", async () => {
    const lazilySeeded = await seedScenarios();

    await getBillingState(observer, now);

    const lazy = await snapshot(lazilySeeded);

    await resetBilling();
    await seedUser(observer);

    const tickSeeded = await seedScenarios();

    await runBillingTick(now);

    const tick = await snapshot(tickSeeded);

    expect(tick).toEqual(lazy);
    expect(lazy).toContainEqual(
      expect.objectContaining({
        name: "cancelling at the exact period end",
        status: "canceled",
      }),
    );
    expect(lazy).toContainEqual(
      expect.objectContaining({
        name: "past due at the exact dunning window end",
        status: "suspended",
      }),
    );
  });
});

describe("page and gate agreement", () => {
  const phaseSeeds: Record<string, SeedOptions> = {
    incomplete: {
      status: "incomplete",
      paymentMethodId: null,
      currentPeriodEnd: null,
    },
    active: {},
    active_cancelling: { cancelAtPeriodEnd: true },
    past_due: {
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
      nextRetryAt: new Date(now.getTime() + DAY_MS),
    },
    past_due_cancelling: {
      status: "past_due",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    },
    past_due_no_payment_method: {
      status: "past_due",
      paymentMethodId: null,
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    },
    suspended: {
      status: "suspended",
      currentPeriodEnd: new Date(now.getTime() - 8 * DAY_MS),
    },
    rebind_required: {
      status: "rebind_required",
      paymentMethodId: null,
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    },
    canceled: { status: "canceled" },
  };

  const expectedGrants: Record<string, boolean> = {
    incomplete: false,
    active: true,
    active_cancelling: true,
    past_due: true,
    past_due_cancelling: true,
    past_due_no_payment_method: true,
    suspended: false,
    rebind_required: false,
    canceled: false,
  };

  for (const [name, seed] of Object.entries(phaseSeeds)) {
    it("agrees on access for " + name, async () => {
      for (const allowTestPayments of [false, true]) {
        for (const isTest of [false, true]) {
          if (allowTestPayments) {
            process.env.BILLING_ALLOW_TEST_PAYMENTS = "true";
          } else {
            delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
          }

          await db.delete(billingSchema.subscription);
          const id = await seedSubscription({
            ...seed,
            userId: observer,
            isTest,
          });

          const expected =
            expectedGrants[name] === true && (!isTest || allowTestPayments);

          const gate = await hasProAccess(observer, now);
          const state = await getBillingState(observer, now);

          expect(gate).toBe(expected);
          expect(state.hasProAccess).toBe(gate);
          expect(state.phase).toBe(name);

          const row = await rowFor(id);
          expect(row.status).toBe(seed.status ?? "active");
        }
      }

      delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
    });
  }
});
