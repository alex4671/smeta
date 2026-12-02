process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { asc, eq } from "drizzle-orm";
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

import type { ProviderPayment } from "../../app/lib/billing/gateway.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let runRenewalTick: (typeof import("../../app/lib/billing/renewals.server"))["runRenewalTick"];
let renewalIdempotencyKey: (typeof import("../../app/lib/billing/renewals.server"))["renewalIdempotencyKey"];
let applyDunningFailure: (typeof import("../../app/lib/billing/dunning.server"))["applyDunningFailure"];
let classifyDecline: (typeof import("../../app/lib/billing/dunning.server"))["classifyDecline"];
let describeDecline: (typeof import("../../app/lib/billing/dunning.server"))["describeDecline"];
let addMonthsClamped: (typeof import("../../app/lib/billing/plans.server"))["addMonthsClamped"];
let hasProAccess: (typeof import("../../app/lib/billing/entitlement.server"))["hasProAccess"];
let getBillingState: (typeof import("../../app/lib/billing/subscription.server"))["getBillingState"];
let settleSubscriptions: (typeof import("../../app/lib/billing/subscription.server"))["settleSubscriptions"];

const userId = "user-1";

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

function declinedPayment(
  reason: string,
  party: "issuer" | "merchant" = "issuer",
): ProviderPayment {
  return providerRenewalPayment({
    id: "provider-declined-" + randomUUID(),
    status: "canceled",
    paid: false,
    cancellation: { party, reason },
  });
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
  cardLast4?: string | null;
  isTest?: boolean;
  periodIndex?: number;
  intervalMonths?: number;
  amountMinor?: number;
  retryCount?: number;
  nextRetryAt?: Date | null;
  lastFailureReason?: string | null;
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
    cardLast4: options.cardLast4 === undefined ? "4242" : options.cardLast4,
    cardBrand: options.cardLast4 === null ? null : "Visa",
    cardExpiryMonth: options.cardLast4 === null ? null : 12,
    cardExpiryYear: options.cardLast4 === null ? null : 2030,
    retryCount: options.retryCount ?? 0,
    nextRetryAt: options.nextRetryAt ?? null,
    lastFailureReason: options.lastFailureReason ?? null,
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

async function paymentRows(subscriptionId: string) {
  return db
    .select()
    .from(billingSchema.payment)
    .where(eq(billingSchema.payment.subscriptionId, subscriptionId))
    .orderBy(asc(billingSchema.payment.attempt));
}

async function insertPayment(values: {
  subscriptionId: string;
  periodIndex: number;
  attempt: number;
  idempotencyKey: string;
  status: "pending" | "succeeded" | "canceled" | "failed";
  providerPaymentId?: string | null;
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

async function seedAutopaymentConsent(): Promise<string> {
  const id = randomUUID();
  const now = new Date();

  await db.insert(billingSchema.consent).values({
    id,
    userId,
    subscriptionId: null,
    kind: "autopayment",
    documentVersion: "2026-11-30",
    wordingHash: "hash",
    amountMinor: 49_000,
    currency: "RUB",
    period: "1 месяц",
    acceptedAt: now,
    ipAddress: null,
    userAgent: null,
    revokedAt: null,
    revocationChannel: null,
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

  const dunning = await import("../../app/lib/billing/dunning.server");
  applyDunningFailure = dunning.applyDunningFailure;
  classifyDecline = dunning.classifyDecline;
  describeDecline = dunning.describeDecline;

  addMonthsClamped = (await import("../../app/lib/billing/plans.server"))
    .addMonthsClamped;
  hasProAccess = (await import("../../app/lib/billing/entitlement.server"))
    .hasProAccess;

  const subscriptionModule =
    await import("../../app/lib/billing/subscription.server");
  getBillingState = subscriptionModule.getBillingState;
  settleSubscriptions = subscriptionModule.settleSubscriptions;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  process.env.BILLING_RENEWALS_ENABLED = "true";
  delete process.env.BILLING_RETRY_DELAYS_HOURS;
  delete process.env.BILLING_DUNNING_DAYS;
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
});

afterEach(() => {
  delete process.env.BILLING_RENEWALS_ENABLED;
  delete process.env.BILLING_RETRY_DELAYS_HOURS;
  delete process.env.BILLING_DUNNING_DAYS;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  delete process.env.BILLING_FISCAL_MODE;
  vi.restoreAllMocks();
});

describe("classifyDecline", () => {
  it.each([
    "card_expired",
    "expired_card",
    "permission_revoked",
    "payment_method_restricted",
    "fraud_suspected",
    "invalid_card",
    "unsupported_card",
    "country_not_supported",
    "merchant_canceled",
    "CARD_EXPIRED",
    "gateway:card_expired",
  ])("classifies %s as permanent", (reason) => {
    expect(classifyDecline(reason)).toBe("permanent");
  });

  it.each([
    "insufficient_funds",
    "issuer_unavailable",
    "timeout",
    "gateway:timeout",
    "network",
    "gateway:network",
    "gateway:forbidden",
    "3d_secure_failed",
    "something_the_provider_invented",
  ])("classifies %s as retryable", (reason) => {
    expect(classifyDecline(reason)).toBe("retryable");
  });

  it("does not cut off access for an empty, null or missing reason", () => {
    expect(classifyDecline("")).toBe("retryable");
    expect(classifyDecline(null)).toBe("retryable");
    expect(classifyDecline(undefined)).toBe("retryable");
  });
});

describe("describeDecline", () => {
  it("turns the stored reason into a sentence for the page", () => {
    expect(describeDecline("insufficient_funds")).toMatch(
      /недостатка средств/i,
    );
    expect(describeDecline("card_expired")).toMatch(/истёк/i);
    expect(describeDecline("permission_revoked")).toMatch(
      /отозвал разрешение/i,
    );
    expect(describeDecline(null)).toBeNull();
  });
});

describe("insufficient funds", () => {
  it("sets past_due, records the next attempt and keeps access inside the window", async () => {
    const now = new Date("2026-11-30T12:00:00.000Z");
    const oldEnd = new Date(now.getTime() - DAY_MS);
    const subscriptionId = await seedSubscription({ currentPeriodEnd: oldEnd });

    provider.createRenewalPayment.mockImplementation(async () =>
      declinedPayment("insufficient_funds"),
    );

    const result = await runRenewalTick(now);

    expect(result.failed).toBe(1);

    const row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("past_due");
    expect(row.retryCount).toBe(1);
    expect(row.nextRetryAt).toEqual(new Date(now.getTime() + 24 * HOUR_MS));
    expect(row.lastFailureReason).toBe("insufficient_funds");
    expect(row.paymentMethodId).toBe("method-1");
    expect(row.cardLast4).toBe("4242");

    await expect(hasProAccess(userId, now)).resolves.toBe(true);

    const state = await getBillingState(userId, now);

    expect(state.status).toBe("past_due");
    expect(state.hasProAccess).toBe(true);
    expect(state.failureReason).toBe("insufficient_funds");
    expect(state.failureMessage).toMatch(/недостатка средств/i);
    expect(state.attemptCount).toBe(1);
    expect(state.maxAttempts).toBe(4);
    expect(state.nextRetryAt).toBe(
      new Date(now.getTime() + 24 * HOUR_MS).toISOString(),
    );
    expect(state.accessEndsAt).toBe(
      new Date(oldEnd.getTime() + 7 * DAY_MS).toISOString(),
    );
  });
});

describe("retry ladder", () => {
  it("follows every rung inside the default window and suspends only after the last", async () => {
    // Defaults only: seven days of access and the three-rung ladder. Every
    // retry must happen before the window closes, so the final rung is reached
    // rather than cut off by the clock.
    const now = new Date("2026-11-30T12:00:00.000Z");
    const subscriptionId = await seedSubscription({ currentPeriodEnd: now });

    provider.createRenewalPayment.mockImplementation(async () =>
      declinedPayment("insufficient_funds"),
    );

    await runRenewalTick(now);

    let row = await subscriptionRow(subscriptionId);

    expect(row.retryCount).toBe(1);
    expect(row.nextRetryAt).toEqual(new Date(now.getTime() + 24 * HOUR_MS));

    const early = await runRenewalTick(new Date(now.getTime() + HOUR_MS));

    expect(early.selected).toBe(0);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(1);

    const second = new Date(now.getTime() + 24 * HOUR_MS);
    await runRenewalTick(second);
    row = await subscriptionRow(subscriptionId);

    expect(row.retryCount).toBe(2);
    expect(row.nextRetryAt).toEqual(new Date(second.getTime() + 48 * HOUR_MS));

    const third = new Date(now.getTime() + 72 * HOUR_MS);
    await runRenewalTick(third);
    row = await subscriptionRow(subscriptionId);

    expect(row.retryCount).toBe(3);
    expect(row.nextRetryAt).toEqual(new Date(third.getTime() + 72 * HOUR_MS));

    // An hour before the final rung the row is still past due, still inside
    // the window, and nothing has been suspended early.
    const almostFinal = new Date(now.getTime() + 143 * HOUR_MS);
    const between = await runRenewalTick(almostFinal);

    expect(between.selected).toBe(0);
    row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("past_due");
    expect(row.retryCount).toBe(3);
    await expect(hasProAccess(userId, almostFinal)).resolves.toBe(true);

    const fourth = new Date(now.getTime() + 144 * HOUR_MS);
    const final = await runRenewalTick(fourth);

    expect(final.failed).toBe(1);

    row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("suspended");
    expect(row.retryCount).toBe(4);
    expect(row.nextRetryAt).toBeNull();
    expect(row.lastFailureReason).toBe("insufficient_funds");

    await expect(hasProAccess(userId, fourth)).resolves.toBe(false);

    const state = await getBillingState(userId, fourth);

    expect(state.maxAttempts).toBe(4);
    expect(state.attemptCount).toBe(4);
    expect(state.accessEndsAt).toBeNull();

    const rows = await paymentRows(subscriptionId);

    expect(rows).toHaveLength(4);
    expect(rows.map((entry) => entry.attempt)).toEqual([1, 2, 3, 4]);
    expect(rows.map((entry) => entry.idempotencyKey)).toEqual([
      renewalIdempotencyKey(subscriptionId, 1),
      renewalIdempotencyKey(subscriptionId, 1, 2),
      renewalIdempotencyKey(subscriptionId, 1, 3),
      renewalIdempotencyKey(subscriptionId, 1, 4),
    ]);
    expect(new Set(rows.map((entry) => entry.idempotencyKey)).size).toBe(4);
    expect(rows.every((entry) => entry.status === "canceled")).toBe(true);

    provider.createRenewalPayment.mockClear();
    const after = await runRenewalTick(new Date(now.getTime() + 400 * HOUR_MS));

    expect(after.selected).toBe(0);
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();
  });
});

describe("permanent declines", () => {
  it.each(["card_expired", "permission_revoked"])(
    "%s requires a new card, clears the method and stops attempts",
    async (reason) => {
      const now = new Date("2026-11-30T12:00:00.000Z");
      const subscriptionId = await seedSubscription({
        currentPeriodEnd: new Date(now.getTime() - DAY_MS),
      });
      const consentId = await seedAutopaymentConsent();

      provider.createRenewalPayment.mockImplementation(async () =>
        declinedPayment(reason),
      );

      const result = await runRenewalTick(now);

      expect(result.failed).toBe(1);

      const row = await subscriptionRow(subscriptionId);

      expect(row.status).toBe("rebind_required");
      expect(row.retryCount).toBe(1);
      expect(row.lastFailureReason).toBe(reason);
      expect(row.nextRetryAt).toBeNull();
      expect(row.paymentMethodId).toBeNull();
      expect(row.cardLast4).toBeNull();
      expect(row.cardBrand).toBeNull();
      expect(row.cardExpiryMonth).toBeNull();
      expect(row.cardExpiryYear).toBeNull();

      await expect(hasProAccess(userId, now)).resolves.toBe(false);

      const [consentRow] = await db
        .select()
        .from(billingSchema.consent)
        .where(eq(billingSchema.consent.id, consentId));

      expect(consentRow.revokedAt).not.toBeNull();
      expect(consentRow.revocationChannel).toBe("dunning");

      provider.createRenewalPayment.mockClear();

      const later = await runRenewalTick(new Date(now.getTime() + 40 * DAY_MS));

      expect(later.selected).toBe(0);
      expect(provider.createRenewalPayment).not.toHaveBeenCalled();

      const state = await getBillingState(userId, now);

      expect(state.status).toBe("rebind_required");
      expect(state.hasProAccess).toBe(false);
      expect(state.failureMessage).toMatch(
        reason === "card_expired" ? /истёк/i : /отозвал разрешение/i,
      );
      expect(state.card).toBeNull();
      expect(state.nextRetryAt).toBeNull();
      expect(state.accessEndsAt).toBeNull();
    },
  );

  it("treats a merchant-cancelled payment as final", async () => {
    const now = new Date("2026-11-30T12:00:00.000Z");
    const subscriptionId = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
    });

    provider.createRenewalPayment.mockImplementation(async () =>
      declinedPayment("canceled", "merchant"),
    );

    await runRenewalTick(now);

    const row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("rebind_required");
    expect(row.paymentMethodId).toBeNull();
  });
});

describe("successful retry", () => {
  it("returns to active and advances the period exactly once", async () => {
    const now = new Date("2026-11-30T12:00:00.000Z");
    const oldEnd = new Date(now.getTime() - 2 * DAY_MS);
    const subscriptionId = await seedSubscription({
      status: "past_due",
      currentPeriodEnd: oldEnd,
      retryCount: 2,
      nextRetryAt: new Date(now.getTime() - HOUR_MS),
      lastFailureReason: "insufficient_funds",
    });

    await insertPayment({
      subscriptionId,
      periodIndex: 1,
      attempt: 1,
      idempotencyKey: renewalIdempotencyKey(subscriptionId, 1),
      status: "canceled",
      providerPaymentId: "provider-old-1",
    });
    await insertPayment({
      subscriptionId,
      periodIndex: 1,
      attempt: 2,
      idempotencyKey: renewalIdempotencyKey(subscriptionId, 1, 2),
      status: "canceled",
      providerPaymentId: "provider-old-2",
    });

    provider.createRenewalPayment.mockResolvedValue(providerRenewalPayment());

    const result = await runRenewalTick(now);

    expect(result.charged).toBe(1);
    expect(provider.createRenewalPayment).toHaveBeenCalledTimes(1);
    expect(provider.createRenewalPayment.mock.calls[0][0].idempotencyKey).toBe(
      renewalIdempotencyKey(subscriptionId, 1, 3),
    );

    const row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("active");
    expect(row.periodIndex).toBe(1);
    expect(row.currentPeriodStart).toEqual(oldEnd);
    expect(row.currentPeriodEnd).toEqual(addMonthsClamped(oldEnd, 1));
    expect(row.retryCount).toBe(0);
    expect(row.nextRetryAt).toBeNull();
    expect(row.lastFailureReason).toBeNull();

    const rows = await paymentRows(subscriptionId);

    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({
      attempt: 3,
      status: "succeeded",
      periodIndex: 1,
    });

    // A second pass must not advance the same renewal again.
    provider.createRenewalPayment.mockClear();
    const again = await runRenewalTick(new Date(now.getTime() + DAY_MS));

    expect(again.charged).toBe(0);
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();

    const after = await subscriptionRow(subscriptionId);

    expect(after.periodIndex).toBe(1);
    expect(after.currentPeriodEnd).toEqual(row.currentPeriodEnd);

    await expect(hasProAccess(userId, now)).resolves.toBe(true);
  });
});

describe("dunning window and settled rows", () => {
  it("suspends a past_due row once the configured window passes", async () => {
    process.env.BILLING_DUNNING_DAYS = "7";

    const now = new Date("2026-11-30T12:00:00.000Z");
    const subscriptionId = await seedSubscription({
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - 8 * DAY_MS),
      retryCount: 1,
      nextRetryAt: new Date(now.getTime() - DAY_MS),
      lastFailureReason: "insufficient_funds",
    });

    await settleSubscriptions(now);

    const row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("suspended");
    expect(row.nextRetryAt).toBeNull();
    await expect(hasProAccess(userId, now)).resolves.toBe(false);

    provider.createRenewalPayment.mockClear();

    const tick = await runRenewalTick(now);

    expect(tick.selected).toBe(0);
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();
  });

  it("never retries a suspended or rebind_required row", async () => {
    const now = new Date("2026-11-30T12:00:00.000Z");
    await seedSubscription({
      status: "suspended",
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
      nextRetryAt: new Date(now.getTime() - DAY_MS),
    });
    await seedSubscription({
      userId: "user-2",
      status: "rebind_required",
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
      nextRetryAt: new Date(now.getTime() - DAY_MS),
    });

    const result = await runRenewalTick(now);

    expect(result.selected).toBe(0);
    expect(provider.createRenewalPayment).not.toHaveBeenCalled();
  });

  it("leaves a retryable row in past_due when attempts remain", async () => {
    const now = new Date("2026-11-30T12:00:00.000Z");
    const subscriptionId = await seedSubscription({
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - DAY_MS),
      retryCount: 1,
      nextRetryAt: new Date(now.getTime() - HOUR_MS),
      lastFailureReason: "insufficient_funds",
    });

    await applyDunningFailure(subscriptionId, "issuer_unavailable", now);

    const row = await subscriptionRow(subscriptionId);

    expect(row.status).toBe("past_due");
    expect(row.retryCount).toBe(2);
    expect(row.nextRetryAt).toEqual(new Date(now.getTime() + 48 * HOUR_MS));
    expect(row.lastFailureReason).toBe("issuer_unavailable");
  });
});
