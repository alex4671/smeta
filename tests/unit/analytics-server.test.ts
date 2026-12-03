process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DAY_MS } from "../../app/lib/analytics/metrics";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AnalyticsServer =
  typeof import("../../app/lib/analytics/analytics.server");
type AnalyticsSchema = typeof import("../../app/lib/db/analytics-schema");
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PaymentsSchema = typeof import("../../app/lib/db/payments-schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type ActsSchema = typeof import("../../app/lib/db/acts-schema");

let db: Db;
let analytics: AnalyticsServer;
let analyticsSchema: AnalyticsSchema;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let paymentsSchema: PaymentsSchema;
let billingSchema: BillingSchema;
let actsSchema: ActsSchema;

const NOW = new Date("2026-12-03T12:00:00.000Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

async function seedUser(id: string, createdAt = daysAgo(60)): Promise<void> {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
    createdAt,
    updatedAt: createdAt,
  });
}

async function seedEstimate(input: {
  id: string;
  userId: string;
  createdAt: Date;
  status?: string;
  sentAt?: Date | null;
  viewedAt?: Date | null;
  approvedAt?: Date | null;
}): Promise<void> {
  await db.insert(estimatesSchema.estimate).values({
    id: input.id,
    userId: input.userId,
    title: "Смета " + input.id,
    status: input.status ?? "draft",
    sentAt: input.sentAt ?? null,
    viewedAt: input.viewedAt ?? null,
    approvedAt: input.approvedAt ?? null,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  });
}

async function seedShareLink(estimateId: string): Promise<void> {
  await db.insert(estimatesSchema.shareLink).values({
    id: randomUUID(),
    estimateId,
    tokenHash: randomUUID().replaceAll("-", ""),
    tokenFormat: "signed",
    purpose: "all",
    createdAt: NOW,
  });
}

async function seedEstimatePayment(input: {
  id: string;
  userId: string;
  estimateId: string;
  amountMinor?: number;
  paidAt?: Date;
}): Promise<void> {
  await db.insert(paymentsSchema.estimatePayment).values({
    id: input.id,
    userId: input.userId,
    estimateId: input.estimateId,
    amountMinor: input.amountMinor ?? 100_000,
    paidAt: input.paidAt ?? daysAgo(5),
    method: "cash",
    status: "succeeded",
    refundedMinor: 0,
    comment: "",
    createdAt: input.paidAt ?? daysAgo(5),
  });
}

async function seedAct(input: {
  id: string;
  userId: string;
  estimateId: string;
  createdAt?: Date;
}): Promise<void> {
  const createdAt = input.createdAt ?? daysAgo(1);
  const revisionId = randomUUID();

  await db.insert(estimatesSchema.estimateRevision).values({
    id: revisionId,
    estimateId: input.estimateId,
    authorUserId: input.userId,
    number: 1,
    label: "",
    kind: "manual",
    variant: "standard",
    snapshot: "{}",
    createdAt,
  });
  await db.insert(actsSchema.estimateAct).values({
    id: input.id,
    userId: input.userId,
    estimateId: input.estimateId,
    revisionId,
    revisionNumber: 1,
    number: "АКТ-2026-0001",
    documentDate: createdAt,
    periodStart: createdAt,
    periodEnd: createdAt,
    amountMinor: 100_000,
    percentBasisPoints: 1_000,
    snapshot: "{}",
    createdAt,
  });
}

async function seedSubscription(input: {
  id: string;
  userId: string;
  amountMinor: number;
  intervalMonths?: number;
  status?: string;
  createdAt?: Date;
  currentPeriodEnd?: Date | null;
  canceledAt?: Date | null;
  cancelAtPeriodEnd?: boolean;
}): Promise<void> {
  const createdAt = input.createdAt ?? daysAgo(60);

  await db.insert(billingSchema.subscription).values({
    id: input.id,
    userId: input.userId,
    planId: "pro-monthly",
    status: (input.status ?? "active") as never,
    amountMinor: input.amountMinor,
    currency: "RUB",
    interval: (input.intervalMonths ?? 1) === 12 ? "year" : "month",
    intervalMonths: input.intervalMonths ?? 1,
    currentPeriodStart: createdAt,
    currentPeriodEnd:
      input.currentPeriodEnd === undefined
        ? daysAgo(-10)
        : input.currentPeriodEnd,
    cancelAtPeriodEnd: input.cancelAtPeriodEnd ?? false,
    isTest: false,
    canceledAt: input.canceledAt ?? null,
    createdAt,
    updatedAt: createdAt,
  });
}

async function seedSubscriptionPayment(input: {
  id: string;
  userId: string;
  subscriptionId: string;
  settledAt?: Date;
}): Promise<void> {
  const at = input.settledAt ?? daysAgo(20);

  await db.insert(billingSchema.payment).values({
    id: input.id,
    userId: input.userId,
    subscriptionId: input.subscriptionId,
    kind: "initial",
    periodIndex: 0,
    attempt: 1,
    idempotencyKey: input.id,
    status: "succeeded",
    amountMinor: 149_000,
    currency: "RUB",
    isTest: false,
    receiptState: "none",
    createdAt: at,
    updatedAt: at,
    settledAt: at,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  analytics = await import("../../app/lib/analytics/analytics.server");
  analyticsSchema = await import("../../app/lib/db/analytics-schema");
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  paymentsSchema = await import("../../app/lib/db/payments-schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  actsSchema = await import("../../app/lib/db/acts-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(analyticsSchema.productEvent);
  await db.delete(paymentsSchema.estimatePayment);
  await db.delete(actsSchema.estimateAct);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.shareView);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.billingEvent);
  await db.delete(authSchema.user);
});

describe("product events", () => {
  it("writes one event per funnel step and ignores a repeated status write", async () => {
    await seedUser("user-a", daysAgo(10));
    await seedEstimate({
      id: "estimate-1",
      userId: "user-a",
      createdAt: daysAgo(9),
      status: "approved",
      sentAt: daysAgo(8),
      viewedAt: daysAgo(7),
      approvedAt: daysAgo(6),
    });
    await seedEstimatePayment({
      id: "payment-1",
      userId: "user-a",
      estimateId: "estimate-1",
      paidAt: daysAgo(5),
    });

    // A reload writes the same timestamp again; the unique dedupe key must
    // keep one row rather than adding a second view or approval.
    await db
      .update(estimatesSchema.estimate)
      .set({ approvedAt: daysAgo(6), viewedAt: daysAgo(7) })
      .where(sql`id = 'estimate-1'`)
      .run();

    const rows = await db
      .select()
      .from(analyticsSchema.productEvent)
      .orderBy(analyticsSchema.productEvent.occurredAt);

    expect(rows.map((row) => row.name)).toEqual([
      "estimate.created",
      "estimate.sent",
      "estimate.viewed",
      "estimate.approved",
      "estimate.payment_received",
    ]);
    expect(new Set(rows.map((row) => row.dedupeKey)).size).toBe(5);

    const snapshot = await analytics.loadAnalytics("all", NOW);

    expect(snapshot.funnel.map((stage) => stage.count)).toEqual([
      1, 1, 1, 1, 1,
    ]);
    expect(snapshot.funnel.map((stage) => stage.fromFirst)).toEqual([
      null,
      1,
      1,
      1,
      1,
    ]);
  });

  it("stores identifiers and time only, never personal data", async () => {
    const columns = await db.all<{ name: string }>(
      sql`pragma table_info(product_event)`,
    );

    expect(columns).toHaveLength(6);
    expect(columns.map((column) => column.name)).toEqual(
      expect.arrayContaining([
        "dedupe_key",
        "estimate_id",
        "id",
        "name",
        "occurred_at",
        "user_id",
      ]),
    );
  });
});

describe("activation", () => {
  it("measures the first estimate and a second one inside 7 and 30 days", async () => {
    await seedUser("user-a", daysAgo(40));
    await seedEstimate({
      id: "a-1",
      userId: "user-a",
      createdAt: daysAgo(39),
    });
    await seedEstimate({
      id: "a-2",
      userId: "user-a",
      createdAt: daysAgo(36),
    });

    await seedUser("user-b", daysAgo(40));
    await seedEstimate({
      id: "b-1",
      userId: "user-b",
      createdAt: daysAgo(39),
    });
    await seedEstimate({
      id: "b-2",
      userId: "user-b",
      createdAt: daysAgo(30),
    });

    await seedUser("user-c", daysAgo(5));
    await seedEstimate({
      id: "c-1",
      userId: "user-c",
      createdAt: daysAgo(4),
    });

    await seedUser("user-d", daysAgo(40));
    await seedEstimate({
      id: "d-1",
      userId: "user-d",
      createdAt: daysAgo(39),
    });

    const all = await analytics.loadAnalytics("all", NOW);

    expect(all.activation.timeToFirst).toEqual({
      users: 4,
      averageMinutes: 1_440,
      medianMinutes: 1_440,
    });
    expect(all.activation.secondEstimate.d7).toEqual({
      numerator: 1,
      denominator: 3,
      value: 1 / 3,
    });
    expect(all.activation.secondEstimate.d30).toEqual({
      numerator: 2,
      denominator: 3,
      value: 2 / 3,
    });
  });

  it("leaves the last thirty days out of an older first-estimate cohort", async () => {
    await seedUser("user-a", daysAgo(40));
    await seedEstimate({
      id: "a-1",
      userId: "user-a",
      createdAt: daysAgo(39),
    });
    await seedUser("user-b", daysAgo(5));
    await seedEstimate({
      id: "b-1",
      userId: "user-b",
      createdAt: daysAgo(4),
    });

    const recent = await analytics.loadAnalytics("30d", NOW);

    expect(recent.activation.timeToFirst.users).toBe(1);
    expect(recent.activation.timeToFirst.medianMinutes).toBe(1_440);
    // D7/D30 stay all-time cohorts: the older account is eligible and has no
    // second estimate yet, while the fresh one is not old enough to count.
    expect(recent.activation.secondEstimate.d7).toEqual({
      numerator: 0,
      denominator: 1,
      value: 0,
    });
    expect(recent.activation.secondEstimate.d30).toEqual({
      numerator: 0,
      denominator: 1,
      value: 0,
    });
  });
});

describe("quality and money", () => {
  it("counts links, approvals, payment and acts against honest bases", async () => {
    for (const id of ["user-a", "user-b", "user-c", "user-d"]) {
      await seedUser(id);
    }

    await seedEstimate({
      id: "estimate-1",
      userId: "user-a",
      createdAt: daysAgo(20),
      status: "approved",
      viewedAt: daysAgo(19),
      approvedAt: daysAgo(18),
    });
    await seedShareLink("estimate-1");
    await seedEstimatePayment({
      id: "estimate-payment-1",
      userId: "user-a",
      estimateId: "estimate-1",
      paidAt: daysAgo(17),
    });
    await seedAct({ id: "act-1", userId: "user-a", estimateId: "estimate-1" });

    await seedEstimate({
      id: "estimate-2",
      userId: "user-b",
      createdAt: daysAgo(20),
      status: "viewed",
      viewedAt: daysAgo(19),
    });
    await seedEstimate({
      id: "estimate-3",
      userId: "user-c",
      createdAt: daysAgo(20),
    });

    await seedSubscription({
      id: "sub-a",
      userId: "user-a",
      amountMinor: 149_000,
      intervalMonths: 1,
    });
    await seedSubscription({
      id: "sub-b",
      userId: "user-b",
      amountMinor: 1_200_000,
      intervalMonths: 12,
    });
    await seedSubscription({
      id: "sub-c",
      userId: "user-c",
      amountMinor: 149_000,
      status: "canceled",
      canceledAt: daysAgo(10),
      currentPeriodEnd: daysAgo(10),
    });
    await seedSubscriptionPayment({
      id: "subscription-payment-a",
      userId: "user-a",
      subscriptionId: "sub-a",
    });

    const snapshot = await analytics.loadAnalytics("all", NOW);

    expect(snapshot.quality.withShareLink).toEqual({
      numerator: 1,
      denominator: 3,
      value: 1 / 3,
    });
    expect(snapshot.quality.viewedToApproved).toEqual({
      numerator: 1,
      denominator: 2,
      value: 1 / 2,
    });
    expect(snapshot.quality.approvedToPaid).toEqual({
      numerator: 1,
      denominator: 1,
      value: 1,
    });
    expect(snapshot.quality.withAct).toEqual({
      numerator: 1,
      denominator: 3,
      value: 1 / 3,
    });
    expect(snapshot.business.freeToPaid).toEqual({
      numerator: 1,
      denominator: 4,
      value: 1 / 4,
    });
    expect(snapshot.business.activePaidUsers).toBe(2);
    expect(snapshot.business.mrrMinor).toBe(249_000);
    expect(snapshot.business.arpuMinor).toBe(124_500);
    expect(snapshot.business.churn30).toEqual({
      numerator: 1,
      denominator: 3,
      value: 1 / 3,
    });
  });
});

describe("empty database", () => {
  it("shows zero counts and unknown rates, not fabricated percentages", async () => {
    const snapshot = await analytics.loadAnalytics("all", NOW);

    expect(snapshot.totals).toEqual({
      users: 0,
      estimates: 0,
      payments: 0,
      acts: 0,
    });
    expect(snapshot.funnel.map((stage) => stage.count)).toEqual([
      0, 0, 0, 0, 0,
    ]);
    expect(snapshot.activation.timeToFirst).toEqual({
      users: 0,
      averageMinutes: null,
      medianMinutes: null,
    });
    expect(snapshot.activation.secondEstimate.d7.value).toBeNull();
    expect(snapshot.activation.secondEstimate.d30.value).toBeNull();
    expect(snapshot.quality.withShareLink.value).toBeNull();
    expect(snapshot.quality.viewedToApproved.value).toBeNull();
    expect(snapshot.quality.approvedToPaid.value).toBeNull();
    expect(snapshot.quality.withAct.value).toBeNull();
    expect(snapshot.business.freeToPaid.value).toBeNull();
    expect(snapshot.business.churn30.value).toBeNull();
    expect(snapshot.business.arpuMinor).toBeNull();
  });
});
