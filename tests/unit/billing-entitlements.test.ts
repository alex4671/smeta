process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type Billing = typeof import("../../app/lib/billing/entitlement.server");
type Access = typeof import("../../app/lib/estimates/estimate-access.server");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let billing: Billing;
let access: Access;

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedSubscription(
  userId: string,
  overrides: Partial<typeof billingSchema.subscription.$inferInsert> = {},
) {
  const now = Date.now();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: "active",
    amountMinor: 149_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now - 10 * DAY_MS),
    currentPeriodEnd: new Date(now + 20 * DAY_MS),
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    ...overrides,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  billing = await import("../../app/lib/billing/entitlement.server");
  access = await import("../../app/lib/estimates/estimate-access.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
});

describe("entitlements from a subscription", () => {
  it("treats the absence of a subscription row as the free tier", async () => {
    await seedUser("free");

    expect(await billing.getEntitlements("free")).toMatchObject({
      tier: "free",
      planId: null,
      features: { estimateUnlimited: false, api: false },
      limits: { estimates: 3 },
    });
    expect(await billing.hasProAccess("free")).toBe(false);
  });

  it("gives a legacy 1 990 ₽ subscription the Про capabilities", async () => {
    await seedUser("legacy");
    await seedSubscription("legacy", {
      planId: "pro-monthly",
      amountMinor: 199_000,
    });

    const entitlements = await billing.getEntitlements("legacy");

    expect(entitlements).toMatchObject({
      tier: "pro",
      planId: "pro-monthly",
      features: {
        pdfWithoutAttribution: true,
        contractorLogo: true,
        materials: true,
        approval: true,
      },
    });
  });

  it("gives Старт an unlimited estimate limit without team capabilities", async () => {
    await seedUser("start");
    await seedSubscription("start", {
      planId: "start-monthly",
      amountMinor: 69_000,
    });

    expect(await billing.getEntitlements("start")).toMatchObject({
      tier: "start",
      limits: { estimates: null },
      features: { estimateUnlimited: true, approval: false },
    });
    expect(await access.estimateAccess("start")).toMatchObject({
      pro: true,
      limit: null,
      used: 0,
      canCreate: true,
    });
  });

  it("maps Бригада and Бизнес to their own capability sets", async () => {
    await seedUser("team");
    await seedUser("business");
    await seedSubscription("team", {
      planId: "team-monthly",
      amountMinor: 299_000,
    });
    await seedSubscription("business", {
      planId: "business-monthly",
      amountMinor: 699_000,
    });

    expect(await billing.getEntitlements("team")).toMatchObject({
      tier: "team",
      features: { approval: true, telegram: true, api: true },
      limits: { users: 5 },
    });
    expect(await billing.getEntitlements("business")).toMatchObject({
      tier: "business",
      features: { api: true, whiteLabel: true },
      limits: { users: 20 },
    });
  });

  it("falls back to free when the subscription no longer grants access", async () => {
    await seedUser("canceled");
    await seedSubscription("canceled", { status: "canceled" });

    expect(await billing.getEntitlements("canceled")).toMatchObject({
      tier: "free",
      planId: null,
      limits: { estimates: 3 },
    });
  });

  it("keeps a test subscription without access and its capabilities when test mode is on", async () => {
    await seedUser("test");
    await seedSubscription("test", { isTest: true });

    expect(await billing.getEntitlements("test")).toMatchObject({
      tier: "free",
    });
  });

  it("keeps the legacy hasProAccess helper in step with the map", async () => {
    await seedUser("check");
    await seedSubscription("check", {
      planId: "team-monthly",
      amountMinor: 299_000,
    });

    expect(await billing.hasProAccess("check")).toBe(true);
    await db
      .update(billingSchema.subscription)
      .set({ status: "canceled" })
      .where(eq(billingSchema.subscription.userId, "check"));
    expect(await billing.hasProAccess("check")).toBe(false);
  });
});

describe("feature gates", () => {
  it("keeps an anonymous caller distinct from a free account", async () => {
    expect(await billing.gateFeature(null, "approval")).toEqual({
      kind: "unauthenticated",
    });

    await seedUser("free-gate");

    expect(await billing.gateFeature("free-gate", "approval")).toMatchObject({
      kind: "not_entitled",
      feature: "approval",
      entitlements: { tier: "free" },
    });
  });

  it("does not give Старт the Про editor or the money cycle", async () => {
    await seedUser("start-gate");
    await seedSubscription("start-gate", { planId: "start-monthly" });

    for (const feature of [
      "variants",
      "materials",
      "approval",
      "act",
      "payments",
      "photos",
    ] as const) {
      expect(await billing.gateFeature("start-gate", feature)).toMatchObject({
        kind: "not_entitled",
        feature,
      });
    }
  });

  it("allows a Pro subscription to every gated capability", async () => {
    await seedUser("pro-gate");
    await seedSubscription("pro-gate");

    for (const feature of [
      "variants",
      "materials",
      "approval",
      "act",
      "payments",
      "photos",
    ] as const) {
      expect(await billing.gateFeature("pro-gate", feature)).toMatchObject({
        kind: "allowed",
        entitlements: { tier: "pro" },
      });
    }
  });
});
