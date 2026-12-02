process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Access = typeof import("../../app/lib/estimates/estimate-access.server");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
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

/** A live Pro subscription: active and inside its paid period. */
async function seedPro(
  userId: string,
  status: "active" | "canceled" = "active",
) {
  const now = Date.now();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status,
    amountMinor: 199_000,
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
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  access = await import("../../app/lib/estimates/estimate-access.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
});

describe("free estimate limit", () => {
  it("allows three estimates and denies the fourth on the server", async () => {
    await seedUser("user-a");

    for (let index = 0; index < 3; index += 1) {
      const allowance = await access.estimateAccess("user-a");

      expect(allowance).toMatchObject({
        pro: false,
        limit: 3,
        used: index,
        canCreate: true,
      });
      await estimates.createEstimate("user-a");
    }

    expect(await access.estimateAccess("user-a")).toMatchObject({
      pro: false,
      limit: 3,
      used: 3,
      canCreate: false,
    });

    await expect(estimates.createEstimate("user-a")).rejects.toBeInstanceOf(
      access.EstimateLimitError,
    );
    expect(await estimates.listEstimates("user-a")).toHaveLength(3);
  });

  it("serialises two concurrent creates at the last free slot", async () => {
    await seedUser("user-a");
    await estimates.createEstimate("user-a");
    await estimates.createEstimate("user-a");

    const results = await Promise.allSettled([
      estimates.createEstimate("user-a"),
      estimates.createEstimate("user-a"),
    ]);

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    expect(await estimates.listEstimates("user-a")).toHaveLength(3);
  });

  it("counts only the user's own estimates", async () => {
    await seedUser("user-a");
    await seedUser("user-b");

    for (let index = 0; index < 3; index += 1) {
      await estimates.createEstimate("user-a");
    }

    expect(await access.estimateAccess("user-b")).toMatchObject({
      pro: false,
      limit: 3,
      used: 0,
      canCreate: true,
    });

    await expect(estimates.createEstimate("user-b")).resolves.toEqual(
      expect.any(String),
    );
  });
});

describe("Pro estimate access", () => {
  it("keeps existing estimates after cancellation but restores the free limit", async () => {
    await seedUser("user-canceled");
    await seedPro("user-canceled");

    for (let index = 0; index < 3; index += 1) {
      await estimates.createEstimate("user-canceled");
    }

    await db
      .update(billingSchema.subscription)
      .set({ status: "canceled" })
      .where(eq(billingSchema.subscription.userId, "user-canceled"));

    expect(await access.estimateAccess("user-canceled")).toMatchObject({
      pro: false,
      limit: 3,
      used: 3,
      canCreate: false,
    });
    expect(await estimates.listEstimates("user-canceled")).toHaveLength(3);
    await expect(
      estimates.createEstimate("user-canceled"),
    ).rejects.toBeInstanceOf(access.EstimateLimitError);
  });

  it("removes the creation limit", async () => {
    await seedUser("user-pro");
    await seedPro("user-pro");

    expect(await access.estimateAccess("user-pro")).toMatchObject({
      pro: true,
      limit: null,
      used: 0,
      canCreate: true,
    });

    for (let index = 0; index < 4; index += 1) {
      await estimates.createEstimate("user-pro");
    }

    expect(await access.estimateAccess("user-pro")).toMatchObject({
      pro: true,
      limit: null,
      used: 4,
      canCreate: true,
    });
    expect(await estimates.listEstimates("user-pro")).toHaveLength(4);
  });
});
