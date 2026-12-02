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

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MONTH_MS = 30 * DAY_MS;

const provider = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  createRenewalPayment: vi.fn<(input: RenewalInput) => Promise<unknown>>(),
  getPayment: vi.fn<(id: string) => Promise<unknown>>(),
  createRefund: vi.fn<() => Promise<unknown>>(),
  getRefund: vi.fn<() => Promise<unknown>>(),
}));

type RenewalInput = {
  amountMinor: number;
  currency: string;
  description: string;
  idempotencyKey: string;
  paymentMethodId: string;
  metadata?: Record<string, string>;
};

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...provider };
});

import { GatewayError } from "../../app/lib/billing/gateway.server";
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let runRenewalTick: (typeof import("../../app/lib/billing/renewals.server"))["runRenewalTick"];
let renewalIdempotencyKey: (typeof import("../../app/lib/billing/renewals.server"))["renewalIdempotencyKey"];
let addMonthsClamped: (typeof import("../../app/lib/billing/plans.server"))["addMonthsClamped"];

const userId = "user-1";

let logged: unknown[][] = [];

function transitionLines(): Array<Record<string, unknown>> {
  return logged
    .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
    .filter(
      (entry) => entry.scope === "state-machine" && entry.machine === "renewal",
    );
}

function billingLines(): Array<Record<string, unknown>> {
  return logged
    .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
    .filter((entry) => entry.scope === "billing");
}

function deferred() {
  let settle: (() => void) | null = null;
  const promise = new Promise<void>((resolve) => {
    settle = resolve;
  });

  return {
    promise,
    resolve: () => {
      settle?.();
    },
  };
}

function providerRenewalPayment(
  overrides: Partial<ProviderPayment> = {},
): ProviderPayment {
  return {
    id: "provider-renewal-1",
    status: "succeeded",
    paid: true,
    test: false,
    amount: { value: "490.00", currency: "RUB" },
    confirmationUrl: null,
    paymentMethod: null,
    cancellation: null,
    createdAt: null,
    ...overrides,
  };
}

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
  status?: "active" | "past_due";
  currentPeriodEnd?: Date;
  nextRetryAt?: Date | null;
  periodIndex?: number;
  amountMinor?: number;
};

async function seedSubscription(options: SeedOptions = {}): Promise<string> {
  const id = randomUUID();
  const now = new Date();
  const end = options.currentPeriodEnd ?? new Date(now.getTime() + DAY_MS);

  await db.insert(billingSchema.subscription).values({
    id,
    userId: options.userId ?? userId,
    planId: "pro-monthly",
    status: options.status ?? "active",
    amountMinor: options.amountMinor ?? 49_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(end.getTime() - MONTH_MS),
    currentPeriodEnd: end,
    periodIndex: options.periodIndex ?? 0,
    cancelAtPeriodEnd: false,
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    retryCount: 0,
    nextRetryAt: options.nextRetryAt ?? null,
    isTest: false,
    createdAt: now,
    updatedAt: now,
  });

  return id;
}

async function subscriptionRow(id: string) {
  const [row] = await db
    .select()
    .from(billingSchema.subscription)
    .where(eq(billingSchema.subscription.id, id));

  return row;
}

async function paymentRows(subscriptionId?: string) {
  const rows = await db.select().from(billingSchema.payment);

  return subscriptionId
    ? rows.filter((row) => row.subscriptionId === subscriptionId)
    : rows;
}

async function insertPayment(values: {
  subscriptionId: string;
  periodIndex: number;
  attempt: number;
  status: "pending" | "succeeded" | "canceled" | "failed";
  providerPaymentId?: string | null;
  failureReason?: string | null;
}) {
  const id = randomUUID();
  const now = new Date();

  await db.insert(billingSchema.payment).values({
    id,
    userId,
    subscriptionId: values.subscriptionId,
    kind: "renewal",
    periodIndex: values.periodIndex,
    attempt: values.attempt,
    providerPaymentId: values.providerPaymentId ?? null,
    idempotencyKey: renewalIdempotencyKey(
      values.subscriptionId,
      values.periodIndex,
      values.attempt,
    ),
    status: values.status,
    amountMinor: 49_000,
    currency: "RUB",
    failureReason: values.failureReason ?? null,
    isTest: false,
    receiptState: "none",
    createdAt: now,
    updatedAt: now,
    settledAt: values.status === "pending" ? null : now,
  });

  return id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");

  const renewals = await import("../../app/lib/billing/renewals.server");
  runRenewalTick = renewals.runRenewalTick;
  renewalIdempotencyKey = renewals.renewalIdempotencyKey;

  addMonthsClamped = (await import("../../app/lib/billing/plans.server"))
    .addMonthsClamped;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  process.env.BILLING_RENEWALS_ENABLED = "true";
  delete process.env.BILLING_RETRY_DELAYS_HOURS;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  delete process.env.BILLING_FISCAL_MODE;

  provider.createRenewalPayment.mockReset();
  provider.getPayment.mockReset();
  logged = [];
  vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
    logged.push(args);
  });

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser(userId);
  await seedUser("user-2");
  await seedUser("user-3");
  await seedUser("user-4");
});

afterEach(() => {
  delete process.env.BILLING_RENEWALS_ENABLED;
  delete process.env.BILLING_RETRY_DELAYS_HOURS;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  delete process.env.BILLING_FISCAL_MODE;
  vi.restoreAllMocks();
});

describe("renewal attempt decisions through the tick", () => {
  it("loses the claim to an overlapping pass and makes no second charge", async () => {
    const now = new Date();
    const due = new Date(now.getTime() - DAY_MS);
    const gatedId = await seedSubscription({ currentPeriodEnd: due });
    const otherId = await seedSubscription({
      userId: "user-2",
      currentPeriodEnd: due,
    });

    const gate = deferred();
    const began = deferred();

    let providerCalls = 0;

    provider.createRenewalPayment.mockImplementation(async () => {
      providerCalls += 1;
      const id = "provider-renewal-" + providerCalls;

      if (providerCalls === 1) {
        began.resolve();
        await gate.promise;
      }

      return providerRenewalPayment({ id });
    });

    // The first pass selects both rows, then waits inside the provider call for
    // the first one. A second pass meanwhile renews the second row, so when the
    // first pass reaches it the row is no longer due: its claim update loses.
    const first = runRenewalTick(now);

    await began.promise;

    const second = await runRenewalTick(now);

    expect(second.claimed).toBe(1);
    expect(second.charged).toBe(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(2);

    gate.resolve();

    const winner = await first;

    expect(winner.claimed).toBe(1);
    expect(winner.charged).toBe(1);
    expect(winner.skipped).toBe(1);

    const lost = transitionLines().filter((entry) => entry.to === "claim_lost");

    expect(lost).toHaveLength(1);
    expect(lost[0]).toMatchObject({
      machine: "renewal",
      from: "unclaimed",
      event: "claim_requested",
      outcome: "rejected",
    });

    expect(
      (await paymentRows(gatedId)).filter((row) => row.status === "succeeded"),
    ).toHaveLength(1);
    expect(
      (await paymentRows(otherId)).filter((row) => row.status === "succeeded"),
    ).toHaveLength(1);

    expect((await subscriptionRow(gatedId)).periodIndex).toBe(1);
    expect((await subscriptionRow(otherId)).periodIndex).toBe(1);
  });

  it("reuses the same row and key after an unresolved timeout", async () => {
    const now = new Date();
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });

    provider.createRenewalPayment.mockRejectedValueOnce(
      new GatewayError({
        kind: "timeout",
        message: "timed out",
        retryable: true,
      }),
    );
    provider.createRenewalPayment.mockResolvedValueOnce(
      providerRenewalPayment(),
    );

    const first = await runRenewalTick(now);

    expect(first.pending).toBe(1);

    const [unresolved] = await paymentRows(subscriptionId);

    expect(unresolved).toMatchObject({
      status: "pending",
      attempt: 1,
      providerPaymentId: null,
      idempotencyKey: renewalIdempotencyKey(subscriptionId, 1),
    });

    const second = await runRenewalTick(now);

    expect(second.charged).toBe(1);

    const calls = provider.createRenewalPayment.mock.calls;

    expect(calls).toHaveLength(2);
    expect(calls[1][0].idempotencyKey).toBe(calls[0][0].idempotencyKey);

    const payments = await paymentRows(subscriptionId);

    expect(payments).toHaveLength(1);
    expect(payments[0].id).toBe(unresolved.id);
    expect(payments[0].status).toBe("succeeded");

    const reuse = transitionLines().filter(
      (entry) =>
        entry.from === "unresolved_timeout" && entry.outcome === "applied",
    );

    expect(reuse).toHaveLength(1);
    expect(reuse[0]).toMatchObject({
      machine: "renewal",
      event: "attempt_decided",
      to: "reuse",
    });
  });

  it("leaves a provider-pending attempt to the sweep instead of charging again", async () => {
    const now = new Date();
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });

    provider.createRenewalPayment.mockResolvedValue(
      providerRenewalPayment({
        status: "pending",
        paid: false,
        confirmationUrl: "https://pay.test/renewal",
      }),
    );

    const first = await runRenewalTick(now);

    expect(first.pending).toBe(1);

    const second = await runRenewalTick(now);

    expect(second.claimed).toBe(1);
    expect(second.skipped).toBe(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(1);
    expect(await paymentRows(subscriptionId)).toHaveLength(1);

    const skipped = billingLines().filter(
      (entry) =>
        entry.event === "renewal.skipped" &&
        entry.reason === "awaiting_provider",
    );

    expect(skipped).toHaveLength(1);
  });

  it("skips a succeeded attempt that did not advance the subscription", async () => {
    const now = new Date();
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });
    const succeeded = await insertPayment({
      subscriptionId,
      periodIndex: 1,
      attempt: 1,
      status: "succeeded",
      providerPaymentId: "provider-old",
    });

    const result = await runRenewalTick(now);

    expect(result.claimed).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.charged).toBe(0);
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();

    const payments = await paymentRows(subscriptionId);

    expect(payments).toHaveLength(1);
    expect(payments[0].id).toBe(succeeded);
    expect((await subscriptionRow(subscriptionId)).periodIndex).toBe(0);

    const skipped = billingLines().filter(
      (entry) =>
        entry.event === "renewal.skipped" &&
        entry.reason === "already_succeeded",
    );

    expect(skipped).toHaveLength(1);

    const decided = transitionLines().filter(
      (entry) => entry.from === "succeeded_unadvanced",
    );

    expect(decided).toHaveLength(1);
    expect(decided[0]).toMatchObject({
      machine: "renewal",
      event: "attempt_decided",
      to: "skipped",
      outcome: "rejected",
      reason: "already_succeeded",
    });
  });

  it("creates the next attempt with a new key after a final decline", async () => {
    const now = new Date();
    const oldEnd = new Date(now.getTime() - DAY_MS);
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: oldEnd,
    });

    provider.createRenewalPayment.mockResolvedValueOnce(
      providerRenewalPayment({
        status: "canceled",
        paid: false,
        cancellation: { party: "issuer", reason: "insufficient_funds" },
      }),
    );
    provider.createRenewalPayment.mockResolvedValueOnce(
      providerRenewalPayment({ id: "provider-renewal-2" }),
    );

    const first = await runRenewalTick(now);

    expect(first.failed).toBe(1);

    const declined = await subscriptionRow(subscriptionId);

    expect(declined.status).toBe("past_due");
    expect(declined.nextRetryAt).toEqual(
      new Date(now.getTime() + 24 * HOUR_MS),
    );

    const retryAt = new Date(now.getTime() + 25 * HOUR_MS);
    const second = await runRenewalTick(retryAt);

    expect(second.charged).toBe(1);

    const calls = provider.createRenewalPayment.mock.calls;

    expect(calls[0][0].idempotencyKey).toBe(
      renewalIdempotencyKey(subscriptionId, 1, 1),
    );
    expect(calls[1][0].idempotencyKey).toBe(
      renewalIdempotencyKey(subscriptionId, 1, 2),
    );
    expect(calls[1][0].idempotencyKey).not.toBe(calls[0][0].idempotencyKey);

    const payments = await paymentRows(subscriptionId);

    expect(payments).toHaveLength(2);
    expect(payments.find((entry) => entry.attempt === 1)).toMatchObject({
      status: "canceled",
      cancellationReason: "insufficient_funds",
    });
    expect(payments.find((entry) => entry.attempt === 2)).toMatchObject({
      status: "succeeded",
      idempotencyKey: renewalIdempotencyKey(subscriptionId, 1, 2),
    });

    const advanced = await subscriptionRow(subscriptionId);

    expect(advanced.periodIndex).toBe(1);
    expect(advanced.currentPeriodEnd).toEqual(addMonthsClamped(oldEnd, 1));
  });

  it("settles a stale period without extending access", async () => {
    const now = new Date();
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });
    const advancedEnd = new Date(now.getTime() + 10 * DAY_MS);
    const gate = deferred();

    provider.createRenewalPayment.mockImplementation(async () => {
      // Another writer advanced the period while the provider was answering,
      // so this charge no longer pays for the subscription's next period.
      await db
        .update(billingSchema.subscription)
        .set({ periodIndex: 1, currentPeriodEnd: advancedEnd })
        .where(eq(billingSchema.subscription.id, subscriptionId));

      await gate.promise;

      return providerRenewalPayment();
    });

    const tick = runRenewalTick(now);

    gate.resolve();

    const result = await tick;

    expect(result.charged).toBe(0);
    expect(result.skipped).toBe(1);

    const row = await subscriptionRow(subscriptionId);

    expect(row.periodIndex).toBe(1);
    expect(row.currentPeriodEnd).toEqual(advancedEnd);

    const [attempt] = await paymentRows(subscriptionId);

    expect(attempt.status).toBe("succeeded");
    expect(attempt.settledAt).not.toBeNull();

    const settled = billingLines().filter(
      (entry) =>
        entry.event === "renewal.skipped" && entry.reason === "stale_period",
    );

    expect(settled).toHaveLength(1);
  });

  it("keeps the renewal tick's charged, pending, failed and skipped paths apart", async () => {
    const now = new Date();
    const due = new Date(now.getTime() - DAY_MS);

    await seedSubscription({ currentPeriodEnd: due });
    await seedSubscription({ userId: "user-2", currentPeriodEnd: due });
    await seedSubscription({ userId: "user-3", currentPeriodEnd: due });
    await seedSubscription({
      userId: "user-4",
      currentPeriodEnd: new Date(now.getTime() + DAY_MS),
    });

    provider.createRenewalPayment
      .mockResolvedValueOnce(providerRenewalPayment({ id: "charged-1" }))
      .mockResolvedValueOnce(
        providerRenewalPayment({
          id: "waiting-1",
          status: "pending",
          paid: false,
        }),
      )
      .mockResolvedValueOnce(
        providerRenewalPayment({
          id: "declined-1",
          status: "canceled",
          paid: false,
          cancellation: { party: "issuer", reason: "insufficient_funds" },
        }),
      );

    const result = await runRenewalTick(now);

    expect(result).toMatchObject({
      enabled: true,
      selected: 3,
      claimed: 3,
      charged: 1,
      pending: 1,
      failed: 1,
      skipped: 0,
    });
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(3);
    expect(await paymentRows()).toHaveLength(3);
  });
});
