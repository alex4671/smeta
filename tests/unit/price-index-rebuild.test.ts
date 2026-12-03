process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  rebuildPriceIndex,
  ensurePriceIndexFresh,
  isPriceIndexFresh,
  PRICE_INDEX_FRESH_MS,
} from "../../app/lib/price-index/rebuild.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type PriceIndexSchema = typeof import("../../app/lib/db/price-index-schema");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let priceIndexSchema: PriceIndexSchema;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedProfile(userId: string, region: string | null) {
  await db.insert(estimatesSchema.contractorProfile).values({
    id: "profile-" + userId,
    userId,
    displayName: "Бригада",
    region,
  });
}

async function seedPriceItem(
  userId: string,
  {
    name,
    unit = "м²",
    price = 120_000,
    cost = 70_000,
    category = "Плитка",
    archived = false,
  }: {
    name: string;
    unit?: string;
    price?: number;
    cost?: number;
    category?: string;
    archived?: boolean;
  },
) {
  await db.insert(priceListSchema.priceItem).values({
    id: "item-" + name,
    userId,
    kind: "work",
    name,
    normalizedName: name.toLocaleLowerCase("ru-RU"),
    unit,
    priceMinor: price,
    costMinor: cost,
    category,
    archivedAt: archived ? new Date() : null,
  });
}

/** Ten observations from three contractors in one group by default. */
async function seedPublishableGroup(region = "moskva") {
  const owners = ["owner-a", "owner-b", "owner-c"];
  const prices = [
    100_000, 110_000, 120_000, 130_000, 140_000, 150_000, 160_000, 170_000,
    180_000, 190_000,
  ];

  for (const [index, owner] of owners.entries()) {
    await seedUser(owner);
    await seedProfile(owner, region);
    for (let offset = 0; offset < 10; offset += 1) {
      if (index !== offset % 3) continue;
      const price = prices[offset]!;
      await seedPriceItem(owner, {
        name: "Укладка-" + offset,
        price,
      });
    }
  }
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceListSchema = await import("../../app/lib/db/price-list-schema");
  priceIndexSchema = await import("../../app/lib/db/price-index-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(priceIndexSchema.priceIndexAggregate);
  await db.delete(priceIndexSchema.priceIndexState);
  await db.delete(priceListSchema.priceItem);
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(authSchema.user);
});

describe("price index rebuild", () => {
  it("writes a publishable aggregate and nothing raw", async () => {
    await seedPublishableGroup();

    const result = await rebuildPriceIndex(new Date("2026-12-03T10:00:00Z"));
    const rows = await db.select().from(priceIndexSchema.priceIndexAggregate);
    const [state] = await db.select().from(priceIndexSchema.priceIndexState);

    expect(result).toMatchObject({
      observationCount: 10,
      groupCount: 1,
      publishedGroupCount: 1,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      region: "moskva",
      categorySlug: "plitka",
      categoryLabel: "Плитка",
      unit: "м²",
      unitKey: "м2",
      sampleCount: 10,
      ownerCount: 3,
      medianMinor: 145_000,
      p25Minor: 120_000,
      p75Minor: 170_000,
    });

    // An aggregate row has no price list, no owner, no client and no cost.
    const keys = Object.keys(rows[0]!);

    expect(keys).not.toContain("costMinor");
    expect(keys).not.toContain("userId");
    expect(keys).not.toContain("name");
    expect(keys).not.toContain("phone");
    expect(JSON.stringify(rows)).not.toContain("owner-a");
    expect(JSON.stringify(rows)).not.toContain("100000");

    expect(state).toMatchObject({
      id: "singleton",
      observationCount: 10,
      groupCount: 1,
      publishedGroupCount: 1,
    });
  });

  it("excludes a contractor with no region", async () => {
    await seedPublishableGroup();
    await seedUser("no-region");
    await seedProfile("no-region", null);
    await seedPriceItem("no-region", { name: "Без региона", price: 1 });

    const result = await rebuildPriceIndex();

    expect(result.observationCount).toBe(10);
    expect(
      await db.select().from(priceIndexSchema.priceIndexAggregate),
    ).toHaveLength(1);
  });

  it("excludes archived and unpriced positions", async () => {
    await seedPublishableGroup();
    await seedUser("dirty");
    await seedProfile("dirty", "moskva");
    await seedPriceItem("dirty", {
      name: "Архив",
      price: 1,
      archived: true,
    });
    await seedPriceItem("dirty", { name: "Ноль", price: 0 });
    await seedPriceItem("dirty", { name: "Без категории", category: "" });
    await seedPriceItem("dirty", { name: "Без единицы", unit: "" });

    const result = await rebuildPriceIndex();

    expect(result.observationCount).toBe(10);
    expect(result.groupCount).toBe(1);
  });

  it("writes a thin group but publishes no figure for it", async () => {
    await seedUser("owner-a");
    await seedProfile("owner-a", "tatarstan");
    await seedPriceItem("owner-a", { name: "Одна", price: 100_000 });

    const result = await rebuildPriceIndex();
    const [row] = await db.select().from(priceIndexSchema.priceIndexAggregate);

    expect(result).toMatchObject({ groupCount: 1, publishedGroupCount: 0 });
    expect(row).toMatchObject({ sampleCount: 1, ownerCount: 1 });
  });

  it("replaces the previous aggregate instead of appending", async () => {
    await seedPublishableGroup();
    await rebuildPriceIndex();
    await seedPriceItem("owner-a", { name: "Новая" });
    await rebuildPriceIndex();

    const rows = await db.select().from(priceIndexSchema.priceIndexAggregate);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.sampleCount).toBe(11);
  });

  it("is fresh for one interval and stale afterwards", () => {
    const rebuilt = new Date("2026-12-03T10:00:00Z");

    expect(isPriceIndexFresh(rebuilt, rebuilt)).toBe(true);
    expect(
      isPriceIndexFresh(
        rebuilt,
        new Date(rebuilt.getTime() + PRICE_INDEX_FRESH_MS - 1),
      ),
    ).toBe(true);
    expect(
      isPriceIndexFresh(
        rebuilt,
        new Date(rebuilt.getTime() + PRICE_INDEX_FRESH_MS),
      ),
    ).toBe(false);
    expect(isPriceIndexFresh(null, rebuilt)).toBe(false);
  });

  it("rebuilds on demand when no aggregate exists, then reuses it", async () => {
    await seedPublishableGroup();
    const now = new Date("2026-12-03T10:00:00Z");

    const first = await ensurePriceIndexFresh(now);
    const second = await ensurePriceIndexFresh(new Date(now.getTime() + 1_000));

    expect(first.rebuilt).toBe(true);
    expect(second.rebuilt).toBe(false);
    expect(
      await db.select().from(priceIndexSchema.priceIndexAggregate),
    ).toHaveLength(1);
  });
});
