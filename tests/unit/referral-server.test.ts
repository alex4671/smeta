process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let growthSchema: typeof import("../../app/lib/db/growth-schema");
let referralServer: typeof import("../../app/lib/growth/referral.server");
let referralDomain: typeof import("../../app/lib/growth/referral");

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-03T12:00:00.000Z");

async function seedUser(id: string) {
  await db.insert(schema.user).values({
    id,
    name: id,
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedSubscription(
  userId: string,
  overrides: Partial<typeof billingSchema.subscription.$inferInsert> = {},
) {
  const now = new Date();
  const id = randomUUID();

  await db.insert(billingSchema.subscription).values({
    id,
    userId,
    planId: "pro-monthly",
    status: "active",
    amountMinor: 149_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now.getTime() - 10 * DAY_MS),
    currentPeriodEnd: new Date(now.getTime() + 20 * DAY_MS),
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    paymentMethodId: "method-referrer",
    retryCount: 0,
    isTest: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  return id;
}

async function codeFor(userId: string): Promise<string> {
  return (await referralServer.getOrCreateReferralCode(userId)).code;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  growthSchema = await import("../../app/lib/db/growth-schema");
  referralServer = await import("../../app/lib/growth/referral.server");
  referralDomain = await import("../../app/lib/growth/referral");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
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

  await seedUser("referrer");
  await seedUser("referee");
});

describe("referral codes", () => {
  it("creates one stable code per account", async () => {
    const first = await referralServer.getOrCreateReferralCode("referrer");
    const second = await referralServer.getOrCreateReferralCode("referrer");

    expect(second.id).toBe(first.id);
    expect(second.code).toBe(first.code);
    expect(first.code).toMatch(/^[A-Z0-9]{8}$/);
  });

  it("creates different codes for different accounts", async () => {
    const a = await codeFor("referrer");
    const b = await codeFor("referee");

    expect(a).not.toBe(b);
  });
});

describe("recording a referral signup", () => {
  it("keeps the code, address and user agent as pending evidence", async () => {
    const code = await codeFor("referrer");

    const outcome = await referralServer.recordReferral({
      refereeUserId: "referee",
      code: code.toLowerCase(),
      ipAddress: "203.0.113.9",
      userAgent: "Mozilla/5.0 Test",
      now: NOW,
    });

    expect(outcome.kind).toBe("recorded");

    const [row] = await db.select().from(growthSchema.referral);
    expect(row).toMatchObject({
      referrerUserId: "referrer",
      refereeUserId: "referee",
      code,
      status: "pending",
      signupIp: "203.0.113.9",
      signupUserAgent: "Mozilla/5.0 Test",
    });
  });

  it("refuses a self-referral and an unknown code", async () => {
    const code = await codeFor("referrer");

    expect(
      await referralServer.recordReferral({
        refereeUserId: "referrer",
        code,
        now: NOW,
      }),
    ).toEqual({ kind: "self" });

    expect(
      await referralServer.recordReferral({
        refereeUserId: "referee",
        code: "NOCODE1",
        now: NOW,
      }),
    ).toEqual({ kind: "unknown_code" });

    await expect(db.select().from(growthSchema.referral)).resolves.toHaveLength(
      0,
    );
  });

  it("records only one referral per account", async () => {
    const code = await codeFor("referrer");
    await seedUser("referee-2");
    const secondCode = await codeFor("referee-2");

    expect(
      (
        await referralServer.recordReferral({
          refereeUserId: "referee",
          code,
          now: NOW,
        })
      ).kind,
    ).toBe("recorded");

    expect(
      await referralServer.recordReferral({
        refereeUserId: "referee",
        code: secondCode,
        now: NOW,
      }),
    ).toEqual({ kind: "duplicate" });
  });
});

describe("referral qualification and reward", () => {
  it("holds the reward until the referee's first payment", async () => {
    const code = await codeFor("referrer");
    const subscriptionId = await seedSubscription("referrer");
    const endBefore = (await db.select().from(billingSchema.subscription))[0]
      .currentPeriodEnd!;
    await referralServer.recordReferral({
      refereeUserId: "referee",
      code,
      now: NOW,
    });

    // Nothing is paid yet: the row is still pending and the period is intact.
    let [row] = await db.select().from(growthSchema.referral);
    expect(row.status).toBe("pending");
    let [subscriptionRow] = await db.select().from(billingSchema.subscription);
    expect(subscriptionRow.currentPeriodEnd).toEqual(endBefore);

    const qualified = await referralServer.qualifyReferral({
      refereeUserId: "referee",
      paymentId: "payment-1",
      paymentMethodId: "method-referee",
      now: NOW,
    });

    expect(qualified?.status).toBe("rewarded");

    [row] = await db.select().from(growthSchema.referral);
    expect(row).toMatchObject({
      status: "rewarded",
      qualifyingPaymentId: "payment-1",
      qualifyingPaymentMethodId: "method-referee",
      rewardDays: referralDomain.REFERRAL_REWARD_DAYS,
      rewardSubscriptionId: subscriptionId,
    });
    expect(row.rewardedAt).toBeInstanceOf(Date);

    [subscriptionRow] = await db.select().from(billingSchema.subscription);
    expect(subscriptionRow.currentPeriodEnd!.getTime()).toBe(
      endBefore.getTime() + referralDomain.REFERRAL_REWARD_DAYS * DAY_MS,
    );
  });

  it("refuses a referee paying with the referrer's card", async () => {
    const code = await codeFor("referrer");
    await seedSubscription("referrer", { paymentMethodId: "method-shared" });
    await referralServer.recordReferral({
      refereeUserId: "referee",
      code,
      now: NOW,
    });

    const outcome = await referralServer.qualifyReferral({
      refereeUserId: "referee",
      paymentId: "payment-1",
      paymentMethodId: "method-shared",
      now: NOW,
    });

    expect(outcome).toBeNull();

    const [row] = await db.select().from(growthSchema.referral);
    expect(row).toMatchObject({
      status: "rejected",
      rejectionReason: "same_payment_method",
    });
    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);
    expect(subscriptionRow.currentPeriodEnd!.getTime()).toBeLessThan(
      NOW.getTime() + 30 * DAY_MS,
    );
  });

  it("keeps the reward qualified when the referrer has no paid period", async () => {
    const code = await codeFor("referrer");
    await referralServer.recordReferral({
      refereeUserId: "referee",
      code,
      now: NOW,
    });

    const outcome = await referralServer.qualifyReferral({
      refereeUserId: "referee",
      paymentId: "payment-1",
      paymentMethodId: "method-referee",
      now: NOW,
    });

    expect(outcome?.status).toBe("qualified");

    const subscriptionId = await seedSubscription("referrer", {
      currentPeriodEnd: new Date(NOW.getTime() + 10 * DAY_MS),
    });
    const paid = await referralServer.payPendingReferralRewards(
      "referrer",
      NOW,
    );

    expect(paid).toBe(1);

    const [row] = await db.select().from(growthSchema.referral);
    expect(row).toMatchObject({
      status: "rewarded",
      rewardSubscriptionId: subscriptionId,
    });
    const [subscriptionRow] = await db
      .select()
      .from(billingSchema.subscription);
    expect(subscriptionRow.currentPeriodEnd!.getTime()).toBe(
      NOW.getTime() +
        10 * DAY_MS +
        referralDomain.REFERRAL_REWARD_DAYS * DAY_MS,
    );
  });

  it("does not pay the same reward twice", async () => {
    const code = await codeFor("referrer");
    await seedSubscription("referrer");
    await referralServer.recordReferral({
      refereeUserId: "referee",
      code,
      now: NOW,
    });
    await referralServer.qualifyReferral({
      refereeUserId: "referee",
      paymentId: "payment-1",
      paymentMethodId: "method-referee",
      now: NOW,
    });

    const [afterFirst] = await db.select().from(billingSchema.subscription);
    const second = await referralServer.qualifyReferral({
      refereeUserId: "referee",
      paymentId: "payment-1",
      paymentMethodId: "method-referee",
      now: NOW,
    });

    expect(second).toBeNull();

    const [afterSecond] = await db.select().from(billingSchema.subscription);
    expect(afterSecond.currentPeriodEnd).toEqual(afterFirst.currentPeriodEnd);
  });

  it("caps a referrer at five rewarded referrals in thirty days", async () => {
    const code = await codeFor("referrer");
    await seedSubscription("referrer");

    for (let index = 0; index < 5; index += 1) {
      const referee = "old-referee-" + index;
      await seedUser(referee);
      await db.insert(growthSchema.referral).values({
        id: randomUUID(),
        referrerUserId: "referrer",
        refereeUserId: referee,
        code,
        status: "rewarded",
        signupIp: null,
        signupUserAgent: null,
        qualifyingPaymentId: "payment-old-" + index,
        qualifyingPaymentMethodId: "method-old-" + index,
        rewardDays: 30,
        rewardedAt: new Date(NOW.getTime() - DAY_MS),
        rewardSubscriptionId: null,
        rejectionReason: null,
        createdAt: new Date(NOW.getTime() - 2 * DAY_MS),
        updatedAt: NOW,
      });
    }

    await referralServer.recordReferral({
      refereeUserId: "referee",
      code,
      now: NOW,
    });

    const outcome = await referralServer.qualifyReferral({
      refereeUserId: "referee",
      paymentId: "payment-1",
      paymentMethodId: "method-referee",
      now: NOW,
    });

    expect(outcome).toBeNull();

    const [row] = await db
      .select()
      .from(growthSchema.referral)
      .where(eq(growthSchema.referral.refereeUserId, "referee"));
    expect(row).toMatchObject({
      status: "rejected",
      rejectionReason: "reward_limit",
    });
  });

  it("summarises invited, pending and earned days for the invite page", async () => {
    const code = await codeFor("referrer");
    await seedSubscription("referrer");
    await referralServer.recordReferral({
      refereeUserId: "referee",
      code,
      now: NOW,
    });
    await referralServer.qualifyReferral({
      refereeUserId: "referee",
      paymentId: "payment-1",
      paymentMethodId: "method-referee",
      now: NOW,
    });

    const summary = await referralServer.referralSummary("referrer");

    expect(summary).toEqual({
      code,
      invited: 1,
      pending: 0,
      qualified: 0,
      rewarded: 1,
      rejected: 0,
      rewardDays: 30,
    });
  });
});
