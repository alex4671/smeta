process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { asc } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { billingConfig } from "../../app/lib/billing/config.server";
import { formatRuDate } from "../../app/lib/utils/dates";
import { recordCheckoutConsents } from "../../app/lib/billing/consent.server";
import {
  cancelAtPeriodEnd,
  getSubscriptionForUser,
  prepareAccountDeletion,
  removePaymentMethod,
  resumeSubscription,
  subscriptionPhase,
} from "../../app/lib/billing/subscription.server";

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date("2026-05-01T10:00:00.000Z");
const userId = "user-1";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");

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
    createdAt: new Date(now.getTime() - 40 * DAY_MS),
    updatedAt: new Date(now.getTime() - 10 * DAY_MS),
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
    acceptedAt: new Date(now.getTime() - 10 * DAY_MS),
  });
}

async function subscriptionRow() {
  return getSubscriptionForUser(userId);
}

async function consentRows() {
  return db
    .select()
    .from(billingSchema.consent)
    .orderBy(asc(billingSchema.consent.kind));
}

function phase(row: Awaited<ReturnType<typeof subscriptionRow>>) {
  if (!row) throw new Error("expected a subscription");

  return subscriptionPhase(row, {
    now,
    dunningDays: billingConfig().dunningDays,
  }).name;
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
  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

describe("cancel at period end through the subscription machine", () => {
  it("moves an active row to active_cancelling and keeps its card", async () => {
    const seeded = await seedSubscription();
    await seedConsents(seeded.id);

    const row = await cancelAtPeriodEnd(userId, now);

    expect(row).toMatchObject({
      status: "active",
      cancelAtPeriodEnd: true,
      paymentMethodId: "method-1",
    });
    expect(row?.canceledAt).toEqual(now);
    expect(phase(await subscriptionRow())).toBe("active_cancelling");

    const stored = await subscriptionRow();
    expect(stored?.canceledAt).toEqual(now);
    expect(stored?.currentPeriodEnd).toEqual(seeded.currentPeriodEnd);
  });

  it("reuses the cancellation time and the revocation on a repeat", async () => {
    await seedSubscription();
    await seedConsents((await subscriptionRow())!.id);

    await cancelAtPeriodEnd(userId, now);
    const later = new Date(now.getTime() + DAY_MS);
    const second = await cancelAtPeriodEnd(userId, later);

    expect(second?.canceledAt).toEqual(now);
    expect((await subscriptionRow())?.canceledAt).toEqual(now);

    const autopayment = (await consentRows()).find(
      (entry) => entry.kind === "autopayment",
    );
    expect(autopayment?.revokedAt).toEqual(now);
    expect(autopayment?.revocationChannel).toBe("account");
  });

  it("moves a past-due row to past_due_cancelling", async () => {
    await seedSubscription({
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - 2 * DAY_MS),
      nextRetryAt: new Date(now.getTime() + DAY_MS),
    });

    await cancelAtPeriodEnd(userId, now);

    expect(phase(await subscriptionRow())).toBe("past_due_cancelling");
  });

  it("names a card-free past-due row by the method it is missing", async () => {
    await seedSubscription({
      status: "past_due",
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
      cardExpiryMonth: null,
      cardExpiryYear: null,
      currentPeriodEnd: new Date(now.getTime() - 2 * DAY_MS),
    });

    await cancelAtPeriodEnd(userId, now);

    expect(phase(await subscriptionRow())).toBe("past_due_no_payment_method");
  });

  it("records the intent on a terminal row without reviving it", async () => {
    const canceledAt = new Date(now.getTime() - 5 * DAY_MS);
    await seedSubscription({
      status: "canceled",
      cancelAtPeriodEnd: false,
      canceledAt,
    });

    const row = await cancelAtPeriodEnd(userId, now);
    const stored = await subscriptionRow();

    expect(row?.cancelAtPeriodEnd).toBe(true);
    expect(stored?.cancelAtPeriodEnd).toBe(true);
    expect(stored?.canceledAt).toEqual(canceledAt);
    expect(stored?.status).toBe("canceled");
  });

  it("records the intent on an unpaid checkout and revokes its consent", async () => {
    const seeded = await seedSubscription({
      status: "incomplete",
      paymentMethodId: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
    });
    await seedConsents(seeded.id);

    const row = await cancelAtPeriodEnd(userId, now);
    const stored = await subscriptionRow();

    expect(row?.cancelAtPeriodEnd).toBe(true);
    expect(stored).toMatchObject({
      status: "incomplete",
      cancelAtPeriodEnd: true,
      canceledAt: now,
    });

    const autopayment = (await consentRows()).find(
      (entry) => entry.kind === "autopayment",
    );
    expect(autopayment?.revokedAt).toEqual(now);
  });
});

describe("resume through the subscription machine", () => {
  it("resumes a cancelling active row and records the fresh consent", async () => {
    await seedSubscription({
      cancelAtPeriodEnd: true,
      canceledAt: new Date(now.getTime() - 3 * DAY_MS),
    });

    const outcome = await resumeSubscription(userId, "consent-2", now);

    expect(outcome.status).toBe("resumed");

    if (outcome.status !== "resumed") return;

    expect(outcome.subscription.consentId).toBe("consent-2");
    const stored = await subscriptionRow();
    expect(stored).toMatchObject({
      cancelAtPeriodEnd: false,
      canceledAt: null,
      consentId: "consent-2",
      status: "active",
    });
    expect(phase(stored)).toBe("active");
  });

  it("is a no-op when the subscription is already renewing", async () => {
    await seedSubscription();

    await expect(resumeSubscription(userId, "consent-2", now)).resolves.toEqual(
      { status: "not_cancelled" },
    );
    expect((await subscriptionRow())?.consentId).toBeNull();
  });

  it("refuses a cancelling row without a saved method", async () => {
    await seedSubscription({
      cancelAtPeriodEnd: true,
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
      cardExpiryMonth: null,
      cardExpiryYear: null,
    });

    await expect(resumeSubscription(userId, "consent-2", now)).resolves.toEqual(
      { status: "no_payment_method" },
    );
    expect((await subscriptionRow())?.cancelAtPeriodEnd).toBe(true);
  });

  it("resumes a past-due row inside its dunning window", async () => {
    await seedSubscription({
      status: "past_due",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(now.getTime() - 2 * DAY_MS),
      nextRetryAt: new Date(now.getTime() + DAY_MS),
    });

    const outcome = await resumeSubscription(userId, null, now);

    expect(outcome.status).toBe("resumed");
    expect(phase(await subscriptionRow())).toBe("past_due");
  });

  it("refuses a past-due row exactly at the end of the window", async () => {
    await seedSubscription({
      status: "past_due",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(
        now.getTime() - billingConfig().dunningDays * DAY_MS,
      ),
    });

    await expect(resumeSubscription(userId, null, now)).resolves.toEqual({
      status: "period_ended",
    });
    expect((await subscriptionRow())?.cancelAtPeriodEnd).toBe(true);
  });

  it("refuses a suspended row", async () => {
    await seedSubscription({ status: "suspended", cancelAtPeriodEnd: true });

    await expect(resumeSubscription(userId, null, now)).resolves.toEqual({
      status: "not_resumable",
    });
  });
});

describe("remove the payment method through the subscription machine", () => {
  it("moves an active row to active_cancelling with no method", async () => {
    await seedSubscription();
    await seedConsents((await subscriptionRow())!.id);

    const row = await removePaymentMethod(userId, now);

    expect(row).toMatchObject({
      status: "active",
      cancelAtPeriodEnd: true,
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
    });
    expect(row?.canceledAt).toEqual(now);
    expect(phase(await subscriptionRow())).toBe("active_cancelling");

    const autopayment = (await consentRows()).find(
      (entry) => entry.kind === "autopayment",
    );
    expect(autopayment?.revocationChannel).toBe("account");
  });

  it("keeps the cancellation time when a card-free row repeats the action", async () => {
    await seedSubscription();
    await removePaymentMethod(userId, now);

    const later = new Date(now.getTime() + DAY_MS);
    const second = await removePaymentMethod(userId, later);

    expect(second?.paymentMethodId).toBeNull();
    expect(second?.canceledAt).toEqual(now);
    expect((await subscriptionRow())?.canceledAt).toEqual(now);
    expect(phase(await subscriptionRow())).toBe("active_cancelling");
  });

  it("keeps a past-due row past due and names the missing method", async () => {
    await seedSubscription({
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - 2 * DAY_MS),
    });

    const row = await removePaymentMethod(userId, now);

    expect(row?.status).toBe("past_due");
    expect(phase(await subscriptionRow())).toBe("past_due_no_payment_method");
  });
});

describe("account deletion through the gate", () => {
  it("blocks an entitled subscription without writing", async () => {
    const seeded = await seedSubscription();

    const outcome = await prepareAccountDeletion(userId, now);

    expect(outcome.allowed).toBe(false);

    if (outcome.allowed) return;

    expect(outcome.message).toContain(formatRuDate(seeded.currentPeriodEnd!));
    expect((await subscriptionRow())?.paymentMethodId).toBe("method-1");
    expect((await subscriptionRow())?.status).toBe("active");
  });

  it("cleans up a suspended row and leaves the retry trail alone", async () => {
    const canceledAt = new Date(now.getTime() - 5 * DAY_MS);
    const seeded = await seedSubscription({
      status: "suspended",
      canceledAt,
      nextRetryAt: new Date(now.getTime() + DAY_MS),
      lastFailureReason: "insufficient_funds",
    });
    await seedConsents(seeded.id);

    await expect(prepareAccountDeletion(userId, now)).resolves.toEqual({
      allowed: true,
    });

    const stored = await subscriptionRow();
    expect(stored).toMatchObject({
      status: "canceled",
      cancelAtPeriodEnd: true,
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
      cardExpiryMonth: null,
      cardExpiryYear: null,
      canceledAt,
      lastFailureReason: "insufficient_funds",
    });
    expect(stored?.nextRetryAt).toEqual(new Date(now.getTime() + DAY_MS));

    const consents = await consentRows();
    const autopayment = consents.find((entry) => entry.kind === "autopayment");
    const personalData = consents.find(
      (entry) => entry.kind === "personal-data",
    );
    expect(autopayment?.revocationChannel).toBe("account-deletion");
    expect(personalData?.revokedAt).toBeNull();
  });

  it("cleans up a rebind-required row", async () => {
    await seedSubscription({
      status: "rebind_required",
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
      cardExpiryMonth: null,
      cardExpiryYear: null,
    });

    await expect(prepareAccountDeletion(userId, now)).resolves.toEqual({
      allowed: true,
    });
    expect((await subscriptionRow())?.status).toBe("canceled");
  });

  it("reuses the stored cancellation time for an already canceled row", async () => {
    const canceledAt = new Date(now.getTime() - 5 * DAY_MS);
    await seedSubscription({ status: "canceled", canceledAt });

    await expect(prepareAccountDeletion(userId, now)).resolves.toEqual({
      allowed: true,
    });

    const stored = await subscriptionRow();
    expect(stored?.status).toBe("canceled");
    expect(stored?.canceledAt).toEqual(canceledAt);
    expect(stored?.paymentMethodId).toBeNull();
  });

  it("cleans up an active row that no longer grants access", async () => {
    await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() - 2 * DAY_MS),
    });

    await expect(prepareAccountDeletion(userId, now)).resolves.toEqual({
      allowed: true,
    });
    expect((await subscriptionRow())?.status).toBe("canceled");
  });

  it("is deletable with no subscription at all", async () => {
    await expect(prepareAccountDeletion(userId, now)).resolves.toEqual({
      allowed: true,
    });
    await expect(consentRows()).resolves.toHaveLength(0);
  });
});
