process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type PriceItemInput = import("../../app/lib/price-list/inputs").PriceItemInput;

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let priceItems: PriceItems;

const TILE: PriceItemInput = {
  kind: "work",
  name: "Укладка плитки",
  unit: "м²",
  priceMinor: 120_000,
  costMinor: 70_000,
  category: "Плитка",
  sku: "A-12",
  supplier: "Стройбаза",
};

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function estimateWithSection(userId = "user-a") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  return { estimateId, sectionId };
}

async function createPriceItem(userId = "user-a") {
  const result = await priceItems.createPriceItem(userId, TILE);

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  const priceSchema = await import("../../app/lib/db/price-list-schema");

  await db.delete(priceSchema.priceItem);
  await db.delete(authSchema.user);
});

describe("inserting a price item into an estimate", () => {
  it("copies name, unit and price and keeps the link", async () => {
    await seedUser("user-a");
    const priceItemId = await createPriceItem();
    const { estimateId, sectionId } = await estimateWithSection();

    const lineId = await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      priceItemId,
    );

    expect(lineId).not.toBeNull();

    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const line = detail?.sections[0]?.items[0];

    expect(line).toMatchObject({
      id: lineId,
      name: "Укладка плитки",
      unit: "м²",
      quantityMilli: 1_000,
      unitPriceMinor: 120_000,
      priceItemId,
    });
    expect(detail?.totalMinor).toBe(120_000);
  });

  it("does not rewrite an estimate when the price item changes later", async () => {
    await seedUser("user-a");
    const priceItemId = await createPriceItem();
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      priceItemId,
    );
    await priceItems.updatePriceItem("user-a", priceItemId, {
      ...TILE,
      priceMinor: 500_000,
    });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.sections[0]?.items[0]).toMatchObject({
      unitPriceMinor: 120_000,
      priceItemId,
    });
    expect(detail?.totalMinor).toBe(120_000);
  });

  it("shows where the position is used, including after an archive", async () => {
    await seedUser("user-a");
    const priceItemId = await createPriceItem();
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      priceItemId,
    );

    expect((await priceItems.listPriceItems("user-a"))[0]?.usageCount).toBe(1);
    expect(
      await priceItems.listPriceItemUsage("user-a", priceItemId),
    ).toMatchObject([
      {
        estimateId,
        estimateTitle: "Новая смета",
        sectionTitle: "Работы",
        itemName: "Укладка плитки",
        quantityMilli: 1_000,
      },
    ]);

    await priceItems.setPriceItemArchived("user-a", priceItemId, true);

    expect(
      await priceItems.listPriceItemUsage("user-a", priceItemId),
    ).toHaveLength(1);
    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items[0]?.name,
    ).toBe("Укладка плитки");
  });

  it("refuses a foreign, missing or archived position", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const { estimateId, sectionId } = await estimateWithSection();
    const foreign = await createPriceItem("user-b");
    const archived = await createPriceItem("user-a");

    await priceItems.setPriceItemArchived("user-a", archived, true);

    expect(
      await estimates.insertPriceItemLine(
        "user-a",
        estimateId,
        sectionId,
        foreign,
      ),
    ).toBeNull();
    expect(
      await estimates.insertPriceItemLine(
        "user-a",
        estimateId,
        sectionId,
        archived,
      ),
    ).toBeNull();
    expect(
      await estimates.insertPriceItemLine(
        "user-a",
        estimateId,
        sectionId,
        "missing",
      ),
    ).toBeNull();
  });

  it("refuses a foreign or off-estimate section", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const priceItemId = await createPriceItem();
    const foreign = await estimateWithSection("user-b");
    const own = await estimateWithSection("user-a");

    expect(
      await estimates.insertPriceItemLine(
        "user-a",
        foreign.estimateId,
        foreign.sectionId,
        priceItemId,
      ),
    ).toBeNull();
    expect(
      await estimates.insertPriceItemLine(
        "user-a",
        own.estimateId,
        foreign.sectionId,
        priceItemId,
      ),
    ).toBeNull();
  });

  it("counts two inserted lines from the same position", async () => {
    await seedUser("user-a");
    const priceItemId = await createPriceItem();
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      priceItemId,
    );
    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      priceItemId,
    );

    const items =
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items ?? [];

    expect(items).toHaveLength(2);
    expect(items.map((item) => item.position)).toEqual([0, 1]);
    expect((await priceItems.listPriceItems("user-a"))[0]?.usageCount).toBe(2);
  });
});
