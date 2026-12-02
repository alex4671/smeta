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

const WORK: PriceItemInput = {
  kind: "work",
  name: "Укладка плитки",
  unit: "м²",
  priceMinor: 150_000,
  costMinor: 80_000,
  category: "Плитка",
  sku: null,
  supplier: null,
};

const TILE: PriceItemInput = {
  kind: "material",
  name: "Керамогранит",
  unit: "м²",
  priceMinor: 90_000,
  costMinor: 50_000,
  category: "Плитка",
  sku: null,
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

async function createPriceItem(userId: string, input: PriceItemInput) {
  const result = await priceItems.createPriceItem(userId, input);

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

async function estimateWithSection(userId = "user-a", title = "Санузел") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, title);

  if (!sectionId) throw new Error("section not created");

  return { estimateId, sectionId };
}

async function seedWorkAndMaterial(userId = "user-a") {
  const workId = await createPriceItem(userId, WORK);
  const materialId = await createPriceItem(userId, TILE);

  const linked = await priceItems.addWorkMaterial(userId, workId, {
    materialPriceItemId: materialId,
    normQuantityMilli: 1_050,
    wasteBasisPoints: 1_000,
    costMinor: null,
    supplier: null,
  });

  if (!linked.ok) throw new Error("link not created");

  return { workId, materialId };
}

async function insertWorkWithMaterials(userId = "user-a") {
  const { workId, materialId } = await seedWorkAndMaterial(userId);
  const { estimateId, sectionId } = await estimateWithSection(userId);

  const workLineId = await estimates.insertPriceItemLine(
    userId,
    estimateId,
    sectionId,
    workId,
  );

  if (!workLineId) throw new Error("line not inserted");

  return { estimateId, sectionId, workLineId, workId, materialId };
}

function itemInput(
  overrides: Partial<
    import("../../app/lib/estimates/inputs").EstimateItemInput
  > = {},
) {
  return {
    name: "Укладка плитки",
    unit: "м²",
    quantityMilli: 10_000,
    unitPriceMinor: 150_000,
    costPriceMinor: 80_000,
    normQuantityMilli: 0,
    wasteBasisPoints: 0,
    clientVisible: true,
    ...overrides,
  };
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

  await db.delete(priceSchema.workMaterial);
  await db.delete(priceSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser("user-a");
});

describe("inserting a work with materials", () => {
  it("brings the material with its norm, waste, prices and link", async () => {
    const { estimateId, workLineId, materialId } =
      await insertWorkWithMaterials();
    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const items = detail?.sections[0]?.items ?? [];

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: workLineId,
      name: "Укладка плитки",
      kind: "work",
      quantityMilli: 1_000,
      unitPriceMinor: 150_000,
      costPriceMinor: 80_000,
      parentItemId: null,
    });
    expect(items[1]).toMatchObject({
      name: "Керамогранит",
      kind: "material",
      parentItemId: workLineId,
      materialPriceItemId: materialId,
      normQuantityMilli: 1_050,
      wasteBasisPoints: 1_000,
      quantityMilli: 1_155,
      unitPriceMinor: 90_000,
      costPriceMinor: 50_000,
      clientVisible: true,
    });
    expect(detail?.subtotalMinor).toBe(150_000 + 103_950);
    expect(detail?.costMinor).toBe(80_000 + 57_750);
    expect(detail?.marginMinor).toBe(116_200);
  });

  it("recomputes the material when the work quantity changes", async () => {
    const { estimateId, sectionId, workLineId } =
      await insertWorkWithMaterials();

    await estimates.saveItem(
      "user-a",
      estimateId,
      sectionId,
      workLineId,
      itemInput(),
    );

    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const material = detail?.sections[0]?.items[1];

    // 10 m² x 1.05 x 1.10 = 11.55 m².
    expect(material?.quantityMilli).toBe(11_550);
    expect(material?.totalMinor).toBe(1_039_500);
    expect(detail?.subtotalMinor).toBe(2_539_500);
    expect(detail?.costMinor).toBe(1_377_500);
    expect(detail?.marginMinor).toBe(1_162_000);
  });

  it("recomputes when the norm or waste changes on the material", async () => {
    const { estimateId, sectionId, workLineId } =
      await insertWorkWithMaterials();

    await estimates.saveItem(
      "user-a",
      estimateId,
      sectionId,
      workLineId,
      itemInput(),
    );

    const materialId =
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items[1]?.id ?? "";

    await estimates.saveItem("user-a", estimateId, sectionId, materialId, {
      name: "Керамогранит",
      unit: "м²",
      quantityMilli: 0,
      unitPriceMinor: 90_000,
      costPriceMinor: 50_000,
      normQuantityMilli: 1_000,
      wasteBasisPoints: 0,
      clientVisible: true,
    });

    const material = (await estimates.getEstimateForUser("user-a", estimateId))
      ?.sections[0]?.items[1];

    expect(material?.quantityMilli).toBe(10_000);
    expect(material?.totalMinor).toBe(900_000);
  });

  it("keeps a hidden material in the cost but out of the client total", async () => {
    const { estimateId, sectionId, workLineId } =
      await insertWorkWithMaterials();

    await estimates.saveItem(
      "user-a",
      estimateId,
      sectionId,
      workLineId,
      itemInput(),
    );

    const materialId =
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items[1]?.id ?? "";

    await estimates.saveItem("user-a", estimateId, sectionId, materialId, {
      name: "Керамогранит",
      unit: "м²",
      quantityMilli: 0,
      unitPriceMinor: 90_000,
      costPriceMinor: 50_000,
      normQuantityMilli: 1_050,
      wasteBasisPoints: 1_000,
      clientVisible: false,
    });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const material = detail?.sections[0]?.items[1];

    expect(detail?.subtotalMinor).toBe(1_500_000);
    expect(detail?.totalMinor).toBe(1_500_000);
    expect(detail?.costMinor).toBe(1_377_500);
    expect(detail?.marginMinor).toBe(122_500);
    expect(material?.clientVisible).toBe(false);
    expect(material?.totalMinor).toBe(1_039_500);
    expect(material?.clientTotalMinor).toBe(0);
  });

  it("does not rewrite the estimate when the catalogue changes later", async () => {
    const { estimateId, materialId } = await insertWorkWithMaterials();

    await priceItems.updatePriceItem("user-a", materialId, {
      ...TILE,
      priceMinor: 500_000,
      costMinor: 400_000,
    });

    const material = (await estimates.getEstimateForUser("user-a", estimateId))
      ?.sections[0]?.items[1];

    expect(material).toMatchObject({
      unitPriceMinor: 90_000,
      costPriceMinor: 50_000,
      materialPriceItemId: materialId,
    });
  });

  it("counts the material line as a use of the price item", async () => {
    const { materialId, workId } = await insertWorkWithMaterials();

    expect(
      (await priceItems.listPriceItems("user-a")).find(
        (item) => item.id === materialId,
      )?.usageCount,
    ).toBe(1);
    expect(
      await priceItems.listPriceItemUsage("user-a", materialId),
    ).toMatchObject([{ itemName: "Керамогранит" }]);
    expect(
      (await priceItems.listPriceItems("user-a")).find(
        (item) => item.id === workId,
      )?.usageCount,
    ).toBe(1);
  });
});

describe("attaching a material to an existing line", () => {
  it("inserts it under the work and derives its quantity", async () => {
    const { estimateId, sectionId } = await estimateWithSection();
    const workLineId = await estimates.addItem(
      "user-a",
      estimateId,
      sectionId,
      itemInput({ name: "Работа", quantityMilli: 5_000 }),
    );
    const materialId = await createPriceItem("user-a", TILE);
    const attached = await estimates.attachMaterialToItem(
      "user-a",
      estimateId,
      sectionId,
      workLineId!,
      materialId,
      { normQuantityMilli: 2_000, wasteBasisPoints: 500 },
    );

    expect(attached).toEqual({ ok: true, id: expect.any(String) });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const material = detail?.sections[0]?.items[1];

    // 5 x 2 x 1.05 = 10.5 m².
    expect(material).toMatchObject({
      kind: "material",
      parentItemId: workLineId,
      quantityMilli: 10_500,
      unitPriceMinor: 90_000,
      costPriceMinor: 50_000,
    });
  });

  it("refuses a foreign, missing or work position", async () => {
    const { estimateId, sectionId } = await estimateWithSection();
    const workLineId = await estimates.addItem(
      "user-a",
      estimateId,
      sectionId,
      itemInput(),
    );

    await seedUser("user-b");
    const foreign = await createPriceItem("user-b", TILE);
    const workPosition = await createPriceItem("user-a", {
      ...WORK,
      name: "Другая работа",
    });

    for (const id of [foreign, workPosition, "missing"]) {
      expect(
        await estimates.attachMaterialToItem(
          "user-a",
          estimateId,
          sectionId,
          workLineId!,
          id,
          { normQuantityMilli: 1_000, wasteBasisPoints: 0 },
        ),
      ).toEqual({ ok: false, reason: "missing" });
    }
  });

  it("removes the material lines when the work is deleted", async () => {
    const { estimateId, sectionId, workLineId } =
      await insertWorkWithMaterials();

    expect(
      await estimates.deleteItem("user-a", estimateId, sectionId, workLineId),
    ).toBe(true);

    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items,
    ).toEqual([]);
  });
});

describe("copying an estimate with materials", () => {
  it("points the copied material at the copied work, not the original", async () => {
    const { estimateId, workLineId } = await insertWorkWithMaterials();
    const copyId = await estimates.duplicateEstimate("user-a", estimateId);

    if (!copyId) throw new Error("copy not created");

    const copy = await estimates.getEstimateForUser("user-a", copyId);
    const items = copy?.sections[0]?.items ?? [];

    expect(items).toHaveLength(2);
    expect(items[0]?.id).not.toBe(workLineId);
    expect(items[1]?.parentItemId).toBe(items[0]?.id);
    expect(items[1]?.quantityMilli).toBe(1_155);
    expect(copy?.subtotalMinor).toBe(253_950);
  });
});

describe("lines without materials", () => {
  it("keep the client total and report zero cost", async () => {
    const { estimateId, sectionId } = await estimateWithSection();
    await estimates.addItem("user-a", estimateId, sectionId, {
      name: "Поклейка обоев",
      unit: "м²",
      quantityMilli: 12_500,
      unitPriceMinor: 100_000,
    });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.subtotalMinor).toBe(1_250_000);
    expect(detail?.totalMinor).toBe(1_250_000);
    expect(detail?.costMinor).toBe(0);
    expect(detail?.marginMinor).toBe(1_250_000);
    expect(detail?.sections[0]?.items[0]).toMatchObject({
      kind: "free",
      clientVisible: true,
      costPriceMinor: 0,
      normQuantityMilli: 0,
      wasteBasisPoints: 0,
    });
  });
});
