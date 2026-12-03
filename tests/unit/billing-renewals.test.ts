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

import { formatRuDate } from "../../app/lib/utils/dates";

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

import { proMonthly } from "./billing-fixtures";
import { GatewayError } from "../../app/lib/billing/gateway.server";
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let runRenewalTick: (typeof import("../../app/lib/billing/renewals.server"))["runRenewalTick"];
let renewalIdempotencyKey: (typeof import("../../app/lib/billing/renewals.server"))["renewalIdempotencyKey"];
let runBillingTick: (typeof import("../../app/lib/billing/scheduler.server"))["runBillingTick"];
let applyProviderPayment: (typeof import("../../app/lib/billing/activation.server"))["applyProviderPayment"];
let addMonthsClamped: (typeof import("../../app/lib/billing/plans.server"))["addMonthsClamped"];
let hasProAccess: (typeof import("../../app/lib/billing/entitlement.server"))["hasProAccess"];

const userId = "user-1";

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
  status?:
    | "incomplete"
    | "active"
    | "past_due"
    | "suspended"
    | "rebind_required"
    | "canceled";
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  paymentMethodId?: string | null;
  isTest?: boolean;
  periodIndex?: number;
  intervalMonths?: number;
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
    intervalMonths: options.intervalMonths ?? 1,
    currentPeriodStart: new Date(end.getTime() - MONTH_MS),
    currentPeriodEnd: end,
    periodIndex: options.periodIndex ?? 0,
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
  id?: string;
  subscriptionId: string;
  periodIndex: number;
  attempt: number;
  idempotencyKey: string;
  status: "pending" | "succeeded" | "canceled" | "failed";
  providerPaymentId?: string | null;
  userId?: string;
}) {
  const id = values.id ?? randomUUID();
  const now = new Date();

  await db.insert(billingSchema.payment).values({
    id,
    userId: values.userId ?? userId,
    subscriptionId: values.subscriptionId,
    kind: "renewal",
    periodIndex: values.periodIndex,
    attempt: values.attempt,
    providerPaymentId: values.providerPaymentId ?? null,
    idempotencyKey: values.idempotencyKey,
    status: values.status,
    amountMinor: 49_000,
    currency: "RUB",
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

  runBillingTick = (await import("../../app/lib/billing/scheduler.server"))
    .runBillingTick;

  applyProviderPayment = (
    await import("../../app/lib/billing/activation.server")
  ).applyProviderPayment;

  addMonthsClamped = (await import("../../app/lib/billing/plans.server"))
    .addMonthsClamped;

  hasProAccess = (await import("../../app/lib/billing/entitlement.server"))
    .hasProAccess;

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
  await seedUser("user-5");
  await seedUser("user-6");
  await seedUser("user-7");
});

afterEach(() => {
  delete process.env.BILLING_RENEWALS_ENABLED;
  delete process.env.BILLING_RETRY_DELAYS_HOURS;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  delete process.env.BILLING_FISCAL_MODE;
  vi.restoreAllMocks();
});

describe("renewal idempotency key", () => {
  it("is stable for one subscription and period and differs for the next", () => {
    const first = renewalIdempotencyKey("sub-1", 1);

    expect(first).toBe(renewalIdempotencyKey("sub-1", 1));
    expect(renewalIdempotencyKey("sub-1", 2)).not.toBe(first);
    expect(renewalIdempotencyKey("sub-2", 1)).not.toBe(first);
  });

  it("uses a new key for each retry attempt after a final decline", () => {
    expect(renewalIdempotencyKey("sub-1", 1, 1)).toBe("renewal:sub-1:1");
    expect(renewalIdempotencyKey("sub-1", 1, 2)).toBe(
      "renewal:sub-1:1:retry:2",
    );
    expect(renewalIdempotencyKey("sub-1", 2, 2)).not.toBe(
      renewalIdempotencyKey("sub-1", 1, 2),
    );
  });
});

describe("due renewal", () => {
  it("charges the stored method and advances exactly one interval", async () => {
    const now = new Date();
    const oldEnd = new Date(now.getTime() - 2 * DAY_MS);
    const subscriptionId = await seedSubscription({ currentPeriodEnd: oldEnd });

    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    const result = await runRenewalTick(now);

    expect(result.enabled).toBe(true);
    expect(result.charged).toBe(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(1);

    const input = provider.createRenewalPayment.mock.calls[0][0];

    expect(input.amountMinor).toBe(49_000);
    expect(input.currency).toBe("RUB");
    expect(input.paymentMethodId).toBe("method-1");
    expect(input.idempotencyKey).toBe(renewalIdempotencyKey(subscriptionId, 1));
    expect(input.description).toContain(proMonthly.name);
    // The description uses the product's UTC date formatter; the test must not
    // compare it with a local-time string that differs between 00:00 and 03:00
    // Moscow time.
    expect(input.description).toContain(formatRuDate(oldEnd));
    expect(input.metadata?.paymentId).toBeTruthy();

    const row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("active");
    expect(row.periodIndex).toBe(1);
    expect(row.currentPeriodStart).toEqual(oldEnd);
    expect(row.currentPeriodEnd).toEqual(addMonthsClamped(oldEnd, 1));
    expect(row.retryCount).toBe(0);
    expect(row.renewalClaimedAt).toBeNull();

    const payments = await paymentRows(subscriptionId);

    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      kind: "renewal",
      periodIndex: 1,
      attempt: 1,
      status: "succeeded",
      providerPaymentId: "provider-renewal-1",
      amountMinor: 49_000,
      currency: "RUB",
    });

    await expect(hasProAccess(userId, now)).resolves.toBe(true);
  });

  it("prints the period's UTC business date just after local midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    try {
      // 00:30 on 3 December in Moscow (UTC+3) is still 2 December in UTC.
      // The period ended two days earlier, so its local date is 1 December
      // while its UTC date is 30 November: exactly the window that used to
      // fail when the test compared against toLocaleDateString("ru-RU").
      const now = new Date("2026-12-02T21:30:00.000Z");
      vi.setSystemTime(now);

      const oldEnd = new Date(now.getTime() - 2 * DAY_MS);
      await seedSubscription({ currentPeriodEnd: oldEnd });

      provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

      await runRenewalTick(now);

      const input = provider.createRenewalPayment.mock.calls[0][0];
      const printed = formatRuDate(oldEnd);
      const local = oldEnd.toLocaleDateString("ru-RU");

      expect(printed).toBe("30.11.2026");
      expect(input.description).toContain(
        proMonthly.name + ": продление подписки, 30.11.2026 — 30.12.2026",
      );

      // Where the local calendar has already rolled over, the local label must
      // not leak into the provider description.
      expect(local !== printed && input.description.includes(local)).toBe(
        false,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends no confirmation object with the renewal request", async () => {
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(Date.now() - DAY_MS),
    });

    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    await runRenewalTick(new Date());

    const input = provider.createRenewalPayment.mock.calls[0][0] as Record<
      string,
      unknown
    >;

    expect(input).not.toHaveProperty("confirmation");
    expect(input).not.toHaveProperty("returnUrl");
    expect(input).not.toHaveProperty("savePaymentMethod");
    expect(subscriptionId).toBeTruthy();
  });

  it("does not charge a subscription that is not yet due", async () => {
    const now = new Date();
    await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() + DAY_MS),
    });

    const result = await runRenewalTick(now);

    expect(provider.createRenewalPayment).not.toHaveBeenCalled();
    expect(result.selected).toBe(0);
    expect(result.charged).toBe(0);
  });
});

describe("due selection", () => {
  it("never selects canceled, card-removed, rebind_required, suspended or incomplete rows", async () => {
    const now = new Date();
    const due = new Date(now.getTime() - DAY_MS);
    const cases: SeedOptions[] = [
      { status: "canceled", currentPeriodEnd: due },
      { status: "rebind_required", currentPeriodEnd: due },
      { status: "suspended", currentPeriodEnd: due },
      { status: "incomplete", currentPeriodEnd: due },
      { status: "active", currentPeriodEnd: due, paymentMethodId: null },
      { status: "active", currentPeriodEnd: due, cancelAtPeriodEnd: true },
      { status: "active", currentPeriodEnd: due, isTest: true },
    ];

    const ids: string[] = [];

    for (const [index, options] of cases.entries()) {
      ids.push(
        await seedSubscription({
          ...options,
          userId: "user-" + (index + 1),
        }),
      );
    }

    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    const result = await runRenewalTick(now);

    expect(provider.createRenewalPayment).not.toHaveBeenCalled();
    expect(result.selected).toBe(0);
    await expect(paymentRows()).resolves.toHaveLength(0);

    for (const id of ids) {
      const row = await subscriptionRow(id);
      expect(row.periodIndex).toBe(0);
    }
  });
});

describe("claiming", () => {
  it("charges once when two passes overlap on the same due row", async () => {
    const now = new Date();
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });

    const gate = deferred();
    const began = deferred();

    provider.createRenewalPayment.mockImplementation(async () => {
      began.resolve();
      await gate.promise;

      return providerRenewalPayment();
    });

    const first = runRenewalTick(now);

    await began.promise;

    const second = await runRenewalTick(now);

    expect(second.claimed).toBe(0);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(1);

    gate.resolve();
    await first;

    const row = await subscriptionRow(subscriptionId);

    expect(row.periodIndex).toBe(1);
    await expect(paymentRows(subscriptionId)).resolves.toHaveLength(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(1);
  });

  it("releases the claim after a retryable timeout so the next pass retries", async () => {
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
    expect((await subscriptionRow(subscriptionId)).periodIndex).toBe(0);
    expect((await subscriptionRow(subscriptionId)).renewalClaimedAt).toBeNull();

    const [pending] = await paymentRows(subscriptionId);

    expect(pending.status).toBe("pending");
    expect(pending.idempotencyKey).toBe(
      renewalIdempotencyKey(subscriptionId, 1),
    );

    const second = await runRenewalTick(now);

    expect(second.charged).toBe(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(2);

    const calls = provider.createRenewalPayment.mock.calls;

    expect(calls[0][0].idempotencyKey).toBe(calls[1][0].idempotencyKey);

    const payments = await paymentRows(subscriptionId);

    expect(payments).toHaveLength(1);
    expect(payments[0].id).toBe(pending.id);
    expect(payments[0].status).toBe("succeeded");
    expect(payments[0].providerPaymentId).toBe("provider-renewal-1");
    expect((await subscriptionRow(subscriptionId)).periodIndex).toBe(1);
  });

  it("leaves a provider-pending charge for the sweep instead of charging again", async () => {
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

    const [pending] = await paymentRows(subscriptionId);

    expect(pending.status).toBe("pending");
    expect(pending.providerPaymentId).toBe("provider-renewal-1");

    const second = await runRenewalTick(now);

    expect(second.charged).toBe(0);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(1);
    expect((await subscriptionRow(subscriptionId)).periodIndex).toBe(0);
  });
});

describe("declines and retries", () => {
  it("moves the subscription to past_due and schedules the first retry", async () => {
    const now = new Date("2026-11-30T12:00:00.000Z");
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });

    provider.createRenewalPayment.mockResolvedValue(
      providerRenewalPayment({
        status: "canceled",
        paid: false,
        cancellation: { party: "issuer", reason: "insufficient_funds" },
      }),
    );

    const result = await runRenewalTick(now);

    expect(result.failed).toBe(1);

    const row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("past_due");
    expect(row.retryCount).toBe(1);
    expect(row.lastFailureReason).toBe("insufficient_funds");
    expect(row.nextRetryAt).toEqual(new Date(now.getTime() + 24 * HOUR_MS));
    expect(row.renewalClaimedAt).toBeNull();

    const [paymentRow] = await paymentRows(subscriptionId);

    expect(paymentRow.status).toBe("canceled");
    expect(paymentRow.cancellationReason).toBe("insufficient_funds");
    expect(paymentRow.attempt).toBe(1);
  });

  it("records a gateway rejection and schedules a retry", async () => {
    const now = new Date();
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });

    provider.createRenewalPayment.mockRejectedValue(
      new GatewayError({
        kind: "rejected",
        message: "no autopayments for this shop",
        code: "forbidden",
        retryable: false,
      }),
    );

    const result = await runRenewalTick(now);

    expect(result.failed).toBe(1);
    expect((await subscriptionRow(subscriptionId)).status).toBe("past_due");

    const [paymentRow] = await paymentRows(subscriptionId);

    expect(paymentRow.status).toBe("failed");
    expect(paymentRow.failureReason).toBe("gateway:forbidden");
  });

  it("a successful retry uses a new key and advances once, not once per attempt", async () => {
    const now = new Date();
    const oldEnd = new Date(now.getTime() - DAY_MS);
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: oldEnd,
    });
    const declinedAttempt = await insertPayment({
      id: "declined-attempt",
      subscriptionId,
      periodIndex: 1,
      attempt: 1,
      idempotencyKey: renewalIdempotencyKey(subscriptionId, 1),
      status: "canceled",
      providerPaymentId: "provider-old",
    });

    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    const result = await runRenewalTick(now);

    expect(result.charged).toBe(1);
    expect(provider.createRenewalPayment.mock.calls[0][0].idempotencyKey).toBe(
      renewalIdempotencyKey(subscriptionId, 1, 2),
    );

    const row = await subscriptionRow(subscriptionId);

    expect(row.periodIndex).toBe(1);
    expect(row.currentPeriodEnd).toEqual(addMonthsClamped(oldEnd, 1));

    // A late settlement of the declined attempt must not advance the period a
    // second time.
    const outcome = await applyProviderPayment(
      declinedAttempt,
      providerRenewalPayment({ id: "provider-old" }),
    );

    expect(outcome.status).toBe("stale");

    const after = await subscriptionRow(subscriptionId);

    expect(after.periodIndex).toBe(1);
    expect(after.currentPeriodEnd).toEqual(row.currentPeriodEnd);

    const late = (await paymentRows(subscriptionId)).find(
      (entry) => entry.id === declinedAttempt,
    );

    expect(late?.status).toBe("succeeded");
    await expect(hasProAccess(userId, now)).resolves.toBe(true);
  });
});

describe("configuration", () => {
  it("charges nothing when renewals are disabled, even when a row is due", async () => {
    process.env.BILLING_RENEWALS_ENABLED = "false";

    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(Date.now() - DAY_MS),
    });

    const direct = await runRenewalTick(new Date());

    expect(direct.enabled).toBe(false);
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();

    const tick = await runBillingTick(new Date());

    expect(tick).toMatchObject({ ran: true, renewals: null });
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();
    expect((await subscriptionRow(subscriptionId)).periodIndex).toBe(0);
  });

  it("runs renewals by default when the switch is unset", async () => {
    delete process.env.BILLING_RENEWALS_ENABLED;

    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(Date.now() - DAY_MS),
    });

    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    const tick = await runBillingTick(new Date());

    expect(tick).toMatchObject({
      ran: true,
      renewals: { enabled: true, charged: 1 },
    });
    expect((await subscriptionRow(subscriptionId)).periodIndex).toBe(1);
  });

  it("runs renewals from the billing tick when enabled", async () => {
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(Date.now() - DAY_MS),
    });

    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    const tick = await runBillingTick(new Date());

    expect(tick).toMatchObject({
      ran: true,
      renewals: { enabled: true, charged: 1 },
    });
    expect((await subscriptionRow(subscriptionId)).periodIndex).toBe(1);
  });
});
