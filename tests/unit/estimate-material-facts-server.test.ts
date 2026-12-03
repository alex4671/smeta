process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type MaterialActuals =
  typeof import("../../app/lib/estimates/material-actuals.server");
type Margin = typeof import("../../app/lib/estimates/margin");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let priceItems: PriceItems;
let actuals: MaterialActuals;
let margin: Margin;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createPriceItem(
  userId: string,
  kind: "work" | "material",
  name: string,
  priceMinor: number,
  costMinor: number,
) {
  const result = await priceItems.createPriceItem(userId, {
    kind,
    name,
    unit: "м²",
    priceMinor,
    costMinor,
    category: "",
    sku: null,
    supplier: null,
  });

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

async function estimateWithSection(userId = "user-a") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Санузел");

  if (!sectionId) throw new Error("section not created");

  return { estimateId, sectionId };
}

async function insertMaterialLine(userId = "user-a") {
  const materialId = await createPriceItem(
    userId,
    "material",
    "Керамогранит",
    90_000,
    50_000,
  );
  const { estimateId, sectionId } = await estimateWithSection(userId);
  const lineId = await estimates.insertPriceItemLine(
    userId,
    estimateId,
    sectionId,
    materialId,
  );

  if (!lineId) throw new Error("line not inserted");

  return { estimateId, sectionId, lineId, materialId };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");
  actuals = await import("../../app/lib/estimates/material-actuals.server");
  margin = await import("../../app/lib/estimates/margin");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateMaterialActual);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  const priceSchema = await import("../../app/lib/db/price-list-schema");

  await db.delete(priceSchema.workMaterial);
  await db.delete(priceSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser("user-a");
});

function input(
  overrides: Partial<
    import("../../app/lib/estimates/margin").MaterialActualInput
  > = {},
) {
  return {
    itemId: null,
    amountMinor: 60_000,
    spentAt: new Date(Date.UTC(2026, 11, 3)),
    supplier: "Стройбаза",
    comment: "",
    ...overrides,
  };
}

describe("material actuals", () => {
  it("records a fact against a material line and leaves the plan alone", async () => {
    const { estimateId, lineId } = await insertMaterialLine();
    const before = await estimates.getEstimateForUser("user-a", estimateId);

    const added = await actuals.addMaterialActual(
      "user-a",
      estimateId,
      input({ itemId: lineId, amountMinor: 70_000 }),
    );

    expect(added.ok).toBe(true);

    const rows = await actuals.listMaterialActuals("user-a", estimateId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      itemId: lineId,
      amountMinor: 70_000,
      supplier: "Стройбаза",
    });

    const after = await estimates.getEstimateForUser("user-a", estimateId);
    expect(after?.costMinor).toBe(before?.costMinor);
    expect(after?.costMinor).toBe(50_000);

    const result = margin.computeEstimateMargin(
      after!,
      rows.map((row) => ({
        itemId: row.itemId,
        amountMinor: row.amountMinor,
      })),
    );

    expect(result.costMinor).toBe(70_000);
    expect(result.varianceMinor).toBe(20_000);
    expect(result.marginMinor).toBe((after?.totalMinor ?? 0) - 70_000);
  });

  it("accepts an estimate-level fact and lists the newest first", async () => {
    const { estimateId } = await insertMaterialLine();

    await actuals.addMaterialActual(
      "user-a",
      estimateId,
      input({
        amountMinor: 10_000,
        spentAt: new Date(Date.UTC(2026, 10, 1)),
      }),
    );
    await actuals.addMaterialActual(
      "user-a",
      estimateId,
      input({
        amountMinor: 20_000,
        spentAt: new Date(Date.UTC(2026, 11, 2)),
      }),
    );

    const rows = await actuals.listMaterialActuals("user-a", estimateId);
    expect(rows.map((row) => row.amountMinor)).toEqual([20_000, 10_000]);
    expect(rows.every((row) => row.itemId === null)).toBe(true);
  });

  it("refuses a work line as a material fact", async () => {
    const workId = await createPriceItem(
      "user-a",
      "work",
      "Укладка плитки",
      150_000,
      80_000,
    );
    const { estimateId, sectionId } = await estimateWithSection();
    const lineId = await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      workId,
    );

    const added = await actuals.addMaterialActual(
      "user-a",
      estimateId,
      input({ itemId: lineId }),
    );

    expect(added).toEqual({ ok: false, reason: "not_material" });
    expect(await actuals.listMaterialActuals("user-a", estimateId)).toEqual([]);
  });

  it("treats a foreign line and a foreign estimate as missing", async () => {
    await seedUser("user-b");
    const foreign = await insertMaterialLine("user-b");
    const own = await insertMaterialLine("user-a");

    expect(
      await actuals.addMaterialActual(
        "user-a",
        own.estimateId,
        input({ itemId: foreign.lineId }),
      ),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(
      await actuals.addMaterialActual(
        "user-a",
        foreign.estimateId,
        input({ itemId: foreign.lineId }),
      ),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await actuals.listMaterialActuals("user-a", own.estimateId)).toEqual(
      [],
    );
  });

  it("deletes only an owned fact of the given estimate", async () => {
    const { estimateId } = await insertMaterialLine();
    const added = await actuals.addMaterialActual(
      "user-a",
      estimateId,
      input(),
    );

    if (!added.ok) throw new Error("fact not added");

    await seedUser("user-b");
    expect(
      await actuals.deleteMaterialActual("user-b", estimateId, added.id),
    ).toBe(false);
    expect(
      await actuals.deleteMaterialActual("user-a", estimateId, added.id),
    ).toBe(true);
    expect(await actuals.listMaterialActuals("user-a", estimateId)).toEqual([]);
  });
});
