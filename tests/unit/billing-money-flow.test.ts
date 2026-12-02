process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const gateway = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  createRenewalPayment: vi.fn<() => Promise<unknown>>(),
  getPayment: vi.fn<() => Promise<unknown>>(),
  createRefund: vi.fn<(input: unknown) => Promise<unknown>>(),
  getRefund: vi.fn<(id: string) => Promise<unknown>>(),
}));

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...gateway };
});

import {
  currentAutopaymentConsent,
  recordCheckoutConsents,
  recordConsent,
  revokeAutopaymentConsent,
} from "../../app/lib/billing/consent.server";
import { hasProAccess } from "../../app/lib/billing/entitlement.server";
import {
  GatewayError,
  type ProviderRefund,
} from "../../app/lib/billing/gateway.server";
import {
  refundPhase,
  receiptPhase,
} from "../../app/lib/billing/money-state.server";
import { formatAmountMinor } from "../../app/lib/billing/plans.server";
import {
  applyProviderRefund,
  cancelNowWithRefund,
  refundAmountForCancellation,
  retryPendingRefunds,
} from "../../app/lib/billing/refunds.server";
import { runRenewalTick } from "../../app/lib/billing/renewals.server";
import {
  cancelAtPeriodEnd,
  resumeSubscription,
  updateSubscription,
} from "../../app/lib/billing/subscription.server";
import { fixedClock, type FixedClock } from "../helpers/fixed-clock";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");

const userId = "user-1";
const DAY_MS = 24 * 60 * 60 * 1000;
const clock: FixedClock = fixedClock("2026-01-15T12:00:00.000Z");
const periodStart = clock.at("2026-01-01T12:00:00.000Z");
const periodEnd = clock.at("2026-01-31T12:00:00.000Z");

function providerRefund(
  overrides: Partial<ProviderRefund> = {},
): ProviderRefund {
  return {
    id: "provider-refund-1",
    status: "succeeded",
    amount: { value: "326.66", currency: "RUB" },
    createdAt: null,
    ...overrides,
  };
}

async function seedUser(email = "ada@example.com") {
  await db.insert(schema.user).values({
    id: userId,
    name: "Ada",
    email,
    emailVerified: false,
  });
}

async function seedSubscription(
  overrides: Partial<typeof billingSchema.subscription.$inferInsert> = {},
) {
  const row = {
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: "active" as const,
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month" as const,
    intervalMonths: 1,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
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
    createdAt: periodStart,
    updatedAt: periodStart,
    ...overrides,
  };

  await db.insert(billingSchema.subscription).values(row);

  return row;
}

async function seedPayment(
  subscriptionId: string,
  overrides: Partial<typeof billingSchema.payment.$inferInsert> = {},
) {
  const id = randomUUID();
  const row = {
    id,
    userId,
    subscriptionId,
    kind: "initial" as const,
    periodIndex: 0,
    attempt: 1,
    providerPaymentId: "provider-" + id,
    idempotencyKey: "checkout:" + id,
    status: "succeeded" as const,
    amountMinor: 49_000,
    currency: "RUB",
    confirmationUrl: null,
    isTest: false,
    cancellationParty: null,
    cancellationReason: null,
    failureReason: null,
    receiptState: "none" as const,
    createdAt: periodStart,
    updatedAt: periodStart,
    settledAt: periodStart,
    ...overrides,
  };

  await db.insert(billingSchema.payment).values(row);

  return row;
}

async function seedRefund(
  payment: { id: string; subscriptionId: string },
  overrides: Partial<typeof billingSchema.refund.$inferInsert> = {},
) {
  const row = {
    id: randomUUID(),
    userId,
    subscriptionId: payment.subscriptionId,
    paymentId: payment.id,
    providerRefundId: null,
    idempotencyKey: "refund:" + payment.id,
    status: "pending" as const,
    amountMinor: 32_666,
    currency: "RUB",
    reason: "cancelled_now_pro_rata",
    receiptState: "none" as const,
    createdAt: periodStart,
    updatedAt: periodStart,
    completedAt: null,
    ...overrides,
  };

  await db.insert(billingSchema.refund).values(row);

  return row;
}

async function subscriptionRow() {
  const [row] = await db
    .select()
    .from(billingSchema.subscription)
    .where(eq(billingSchema.subscription.userId, userId))
    .limit(1);

  return row ?? null;
}

async function refundRows() {
  return db.select().from(billingSchema.refund);
}

async function consentRows() {
  return db.select().from(billingSchema.consent);
}

async function paymentRows() {
  return db.select().from(billingSchema.payment);
}

function echoRefundAmount() {
  gateway.createRefund.mockImplementation(async (input) => {
    const sent = input as { amountMinor: number; currency: string };

    return providerRefund({
      amount: {
        value: formatAmountMinor(sent.amountMinor),
        currency: sent.currency,
      },
    });
  });
}

type InfoSpy = { mock: { calls: unknown[][] } };

function transitionLines(spy: InfoSpy): Array<Record<string, unknown>> {
  return spy.mock.calls
    .map((call) => call[0])
    .filter((value): value is string => typeof value === "string")
    .map((value) => JSON.parse(value) as Record<string, unknown>)
    .filter((value) => value.scope === "state-machine");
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

  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_RECEIPT_VAT_CODE;
  process.env.BILLING_RENEWALS_ENABLED = "false";
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

describe("the provider minimum refund remainder", () => {
  const cases: Array<{
    name: string;
    charge: number;
    already: number;
    unused: number;
    expected: number;
  }> = [
    {
      name: "refunds the whole charge when one ruble would be left",
      charge: 49_000,
      already: 0,
      unused: 48_900,
      expected: 49_000,
    },
    {
      name: "keeps a partial refund when more than one ruble would be left",
      charge: 49_000,
      already: 0,
      unused: 48_899,
      expected: 48_899,
    },
    {
      name: "uses only the unrefunded remainder after an earlier refund",
      charge: 49_000,
      already: 100,
      unused: 49_000,
      expected: 48_900,
    },
    {
      name: "never exceeds the charge",
      charge: 10_000,
      already: 0,
      unused: 49_000,
      expected: 10_000,
    },
    {
      name: "refunds nothing once the period is used",
      charge: 49_000,
      already: 0,
      unused: 0,
      expected: 0,
    },
  ];

  for (const entry of cases) {
    it("provider minimum: " + entry.name, () => {
      expect(
        refundAmountForCancellation({
          chargeAmountMinor: entry.charge,
          alreadyRefundedMinor: entry.already,
          unusedMinor: entry.unused,
        }),
      ).toBe(entry.expected);
    });
  }
});

describe("one refund per payment", () => {
  it("reuses the stored row and makes one provider call when cancellation repeats", async () => {
    const subscription = await seedSubscription();
    await seedPayment(subscription.id);
    gateway.createRefund.mockImplementation(async (input) => {
      const sent = input as { amountMinor: number; currency: string };

      return providerRefund({
        status: "pending",
        amount: {
          value: formatAmountMinor(sent.amountMinor),
          currency: sent.currency,
        },
      });
    });

    const first = await cancelNowWithRefund(userId, "account", clock.now);
    const second = await cancelNowWithRefund(userId, "account", clock.now);

    expect(gateway.createRefund).toHaveBeenCalledTimes(1);
    await expect(refundRows()).resolves.toHaveLength(1);

    if (first.status !== "canceled" || second.status !== "canceled") {
      throw new Error("expected a cancellation");
    }

    expect(second.refund?.id).toBe(first.refund?.id);
    expect(second.refund?.status).toBe("pending");

    const [row] = await refundRows();
    expect(refundPhase(row).phase).toBe("pending_sent");
  });
});

describe("refund mismatch and retry", () => {
  it("leaves an amount mismatch pending and retries the same row later", async () => {
    const subscription = await seedSubscription();
    const payment = await seedPayment(subscription.id);
    const stored = await seedRefund(payment);

    const mismatch = await applyProviderRefund(
      stored.id,
      providerRefund({ amount: { value: "1.00", currency: "RUB" } }),
      clock.now,
    );

    expect(mismatch).toEqual({
      status: "mismatch",
      refundId: stored.id,
      reason: "amount",
    });

    const untouched = (await refundRows())[0];
    expect(untouched.status).toBe("pending");
    expect(untouched.providerRefundId).toBeNull();
    expect(refundPhase(untouched).phase).toBe("pending_unsent");

    gateway.createRefund.mockResolvedValue(providerRefund());
    const retried = await retryPendingRefunds(clock.plusDays(1));

    expect(retried).toMatchObject({ scanned: 1, succeeded: 1, pending: 0 });
    const settled = (await refundRows())[0];
    expect(settled.status).toBe("succeeded");
    expect(refundPhase(settled).phase).toBe("succeeded");
  });

  it("leaves a provider identifier mismatch pending", async () => {
    const subscription = await seedSubscription();
    const payment = await seedPayment(subscription.id);
    const stored = await seedRefund(payment, {
      providerRefundId: "provider-refund-other",
    });

    const mismatch = await applyProviderRefund(
      stored.id,
      providerRefund({ id: "provider-refund-1" }),
      clock.now,
    );

    expect(mismatch).toEqual({
      status: "mismatch",
      refundId: stored.id,
      reason: "provider_refund_id",
    });

    const untouched = (await refundRows())[0];
    expect(untouched.status).toBe("pending");
    expect(untouched.providerRefundId).toBe("provider-refund-other");
    expect(refundPhase(untouched).phase).toBe("pending_sent");
  });
});

describe("cancelling now without a reachable provider", () => {
  it("stops access, keeps the refund unsent and settles it on the next retry", async () => {
    const subscription = await seedSubscription();
    await seedPayment(subscription.id);
    gateway.createRefund.mockRejectedValue(
      new GatewayError({
        kind: "timeout",
        message: "timed out",
        retryable: true,
      }),
    );

    const outcome = await cancelNowWithRefund(userId, "account", clock.now);

    if (outcome.status !== "canceled") throw new Error("expected cancellation");

    expect(outcome.refund?.status).toBe("pending");
    await expect(hasProAccess(userId, clock.now)).resolves.toBe(false);

    const [pending] = await refundRows();
    expect(pending.providerRefundId).toBeNull();
    expect(refundPhase(pending)).toMatchObject({
      phase: "pending_unsent",
      awaitsProviderCall: true,
    });

    echoRefundAmount();
    const retried = await retryPendingRefunds(clock.plusMs(60_000));

    expect(retried).toMatchObject({ scanned: 1, succeeded: 1 });
    const [settled] = await refundRows();
    expect(refundPhase(settled).phase).toBe("succeeded");
  });
});

async function seedConsents(): Promise<string> {
  const subscription = await subscriptionRow();

  if (!subscription) throw new Error("expected a subscription");

  const consents = await recordCheckoutConsents({
    userId,
    subscriptionId: subscription.id,
    amountMinor: 49_000,
    currency: "RUB",
    period: "1 месяц",
    acceptedAt: clock.at("2026-01-01T12:00:00.000Z"),
  });
  const autopayment = consents[0];

  await updateSubscription(subscription.id, { consentId: autopayment.id });

  return autopayment.id;
}

describe("the current autopayment consent", () => {
  it("returns the latest open autopayment row and ignores the other kind", async () => {
    await seedSubscription();
    const first = await seedConsents();

    const second = await recordConsent({
      userId,
      subscriptionId: (await subscriptionRow())!.id,
      kind: "autopayment",
      amountMinor: 49_000,
      currency: "RUB",
      period: "1 месяц",
      acceptedAt: clock.plusHours(1),
    });

    const current = await currentAutopaymentConsent(userId);

    expect(current?.id).toBe(second.id);
    expect(current?.kind).toBe("autopayment");
    expect(current?.id).not.toBe(first);
    await expect(consentRows()).resolves.toHaveLength(3);
  });

  it("clears the subscription pointer when cancellation revokes the current consent", async () => {
    const subscription = await seedSubscription();
    const consentId = await seedConsents();

    expect((await subscriptionRow())?.consentId).toBe(consentId);

    await cancelAtPeriodEnd(userId, clock.now);

    expect((await subscriptionRow())?.consentId).toBeNull();
    await expect(currentAutopaymentConsent(userId)).resolves.toBeNull();

    const consents = await consentRows();
    const autopayment = consents.find((entry) => entry.kind === "autopayment");
    const personalData = consents.find(
      (entry) => entry.kind === "personal-data",
    );

    expect(autopayment?.revokedAt).toEqual(clock.now);
    expect(personalData?.revokedAt).toBeNull();
    expect(subscription.id).toBe((await subscriptionRow())?.id);
  });

  it("points at the fresh consent after cancel and resume", async () => {
    await seedSubscription();
    const revokedConsentId = await seedConsents();

    await cancelAtPeriodEnd(userId, clock.now);
    await revokeAutopaymentConsent(userId, "account", clock.now);

    const subscription = await subscriptionRow();
    const later = await recordConsent({
      userId,
      subscriptionId: subscription!.id,
      kind: "autopayment",
      amountMinor: 49_000,
      currency: "RUB",
      period: "1 месяц",
      acceptedAt: clock.plusHours(1),
    });

    const outcome = await resumeSubscription(userId, later.id, clock.now);

    expect(outcome.status).toBe("resumed");
    expect((await subscriptionRow())?.consentId).toBe(later.id);

    const current = await currentAutopaymentConsent(userId);
    expect(current?.id).toBe(later.id);
    expect(current?.id).not.toBe(revokedConsentId);
    expect(current?.revokedAt).toBeNull();
  });
});

describe("receipt phases for money side effects", () => {
  it("keeps a self-employed refund without a receipt", async () => {
    const subscription = await seedSubscription();
    await seedPayment(subscription.id);
    echoRefundAmount();

    await cancelNowWithRefund(userId, "account", clock.now);

    const [row] = await refundRows();
    expect(row.receiptState).toBe("none");
    expect(receiptPhase(row.receiptState, "none")).toBe("not_required");
  });

  it("keeps a blocked provider-mode refund pending instead of sending it without a receipt", async () => {
    process.env.BILLING_FISCAL_MODE = "provider";
    process.env.BILLING_RECEIPT_VAT_CODE = "1";
    await db.delete(schema.user);
    await seedUser("");

    const subscription = await seedSubscription();
    await seedPayment(subscription.id);

    const outcome = await cancelNowWithRefund(userId, "account", clock.now);

    if (outcome.status !== "canceled") throw new Error("expected cancellation");

    expect(outcome.refund?.status).toBe("pending");
    expect(gateway.createRefund).not.toHaveBeenCalled();

    const [row] = await refundRows();
    expect(row.status).toBe("pending");
    expect(refundPhase(row).phase).toBe("pending_unsent");
    expect(receiptPhase(row.receiptState, "provider")).toBe("pending");
  });

  it("keeps a successful provider-mode refund receipt pending", async () => {
    process.env.BILLING_FISCAL_MODE = "provider";
    process.env.BILLING_RECEIPT_VAT_CODE = "1";

    const subscription = await seedSubscription();
    await seedPayment(subscription.id);
    echoRefundAmount();

    await cancelNowWithRefund(userId, "account", clock.now);

    const [row] = await refundRows();
    expect(row.status).toBe("succeeded");
    expect(row.receiptState).toBe("pending");
    expect(receiptPhase(row.receiptState, "provider")).toBe("pending");
  });

  it("records a failed receipt phase on a renewal that cannot carry a receipt", async () => {
    process.env.BILLING_RENEWALS_ENABLED = "true";
    process.env.BILLING_FISCAL_MODE = "provider";
    process.env.BILLING_RECEIPT_VAT_CODE = "1";
    await db.delete(schema.user);
    await seedUser("");

    await seedSubscription({
      currentPeriodStart: new Date(clock.now.getTime() - 31 * DAY_MS),
      currentPeriodEnd: new Date(clock.now.getTime() - DAY_MS),
    });

    const result = await runRenewalTick(clock.now);

    expect(result.failed).toBe(1);
    expect(gateway.createRenewalPayment).not.toHaveBeenCalled();

    const [row] = await paymentRows();
    expect(row.failureReason).toContain("receipt");
    expect(row.receiptState).toBe("failed");
    expect(receiptPhase(row.receiptState, "provider")).toBe("failed");
  });
});

describe("structured money transitions", () => {
  it("logs one line for a refund mismatch and a consent revocation", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const subscription = await seedSubscription();
    const payment = await seedPayment(subscription.id);
    const stored = await seedRefund(payment);

    await applyProviderRefund(
      stored.id,
      providerRefund({ amount: { value: "1.00", currency: "RUB" } }),
      clock.now,
    );

    const consents = await recordCheckoutConsents({
      userId,
      subscriptionId: subscription.id,
      amountMinor: 49_000,
      currency: "RUB",
      period: "1 месяц",
      acceptedAt: clock.now,
    });
    await updateSubscription(subscription.id, {
      consentId: consents[0].id,
    });
    await cancelAtPeriodEnd(userId, clock.now);

    const lines = transitionLines(info);
    info.mockRestore();

    expect(lines).toContainEqual(
      expect.objectContaining({
        machine: "refund",
        from: "pending_unsent",
        event: "provider_refund_checked",
        to: "mismatch",
        outcome: "rejected",
        reason: "amount",
      }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        machine: "consent",
        from: "open",
        event: "autopayment_revoked",
        to: "revoked",
        outcome: "applied",
      }),
    );

    for (const line of lines) {
      const serialised = JSON.stringify(line);

      expect(serialised).not.toContain("4242");
      expect(serialised).not.toContain("method-1");
      expect(serialised).not.toContain("secret");
    }
  });

  it("logs a rejected receipt decision without sending the refund", async () => {
    process.env.BILLING_FISCAL_MODE = "provider";
    process.env.BILLING_RECEIPT_VAT_CODE = "1";
    await db.delete(schema.user);
    await seedUser("");

    const subscription = await seedSubscription();
    await seedPayment(subscription.id);

    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await cancelNowWithRefund(userId, "account", clock.now);
    const lines = transitionLines(info);
    info.mockRestore();

    expect(gateway.createRefund).not.toHaveBeenCalled();
    expect(lines).toContainEqual(
      expect.objectContaining({
        machine: "receipt",
        from: "pending",
        event: "decided:refund",
        to: "pending",
        outcome: "rejected",
        reason: "missing_payer_email",
      }),
    );
  });
});
