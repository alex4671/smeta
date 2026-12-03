process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ProcurementSchema = typeof import("../../app/lib/db/procurement-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type Procurement =
  typeof import("../../app/lib/procurement/procurement.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let procurementSchema: ProcurementSchema;
let estimates: Estimates;
let priceItems: PriceItems;
let procurement: Procurement;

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
  supplier: string | null = null,
  category = "",
) {
  const result = await priceItems.createPriceItem(userId, {
    kind,
    name,
    unit: "м²",
    priceMinor,
    costMinor,
    category,
    sku: null,
    supplier,
  });

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

async function estimateWithMaterial(userId = "user-a") {
  const materialId = await createPriceItem(
    userId,
    "material",
    "Керамогранит",
    90_000,
    50_000,
    "Стройбаза",
    "Плитка",
  );
  const workId = await createPriceItem(
    userId,
    "work",
    "Укладка плитки",
    150_000,
    80_000,
  );
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Санузел");

  if (!sectionId) throw new Error("section not created");

  const workLineId = await estimates.insertPriceItemLine(
    userId,
    estimateId,
    sectionId,
    workId,
  );

  if (!workLineId) throw new Error("work line not inserted");

  const attached = await estimates.attachMaterialToItem(
    userId,
    estimateId,
    sectionId,
    workLineId,
    materialId,
    { normQuantityMilli: 1_050, wasteBasisPoints: 1_000 },
  );

  if (!attached.ok) throw new Error("material not attached");

  return { estimateId, sectionId, workLineId, lineId: attached.id };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  procurementSchema = await import("../../app/lib/db/procurement-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");
  procurement = await import("../../app/lib/procurement/procurement.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(procurementSchema.estimateProcurementOffer);
  await db.delete(procurementSchema.estimateProcurementItem);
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

describe("procurement persistence", () => {
  it("saves a decision, updates it, and keeps it across estimate changes", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();

    const first = await procurement.saveProcurementItem(
      "user-a",
      estimateId,
      lineId,
      {
        status: "ordered",
        quantityMilli: 12_000,
        supplier: "Плитка-Плюс",
        note: "Ждать 3 дня",
      },
    );

    expect(first).toBe("ok");

    let state = await procurement.listProcurementState("user-a", estimateId);
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({
      itemId: lineId,
      status: "ordered",
      quantityMilli: 12_000,
      supplier: "Плитка-Плюс",
      note: "Ждать 3 дня",
      snapshotName: "Керамогранит",
      snapshotUnit: "м²",
      snapshotCategory: "Плитка",
      snapshotSupplier: "Стройбаза",
      snapshotQuantityMilli: 12_000,
    });

    // A work change moves the estimate quantity. The mark and the manual
    // quantity stay on the same row, because the row is keyed by the line.
    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const work = detail?.sections[0]?.items.find(
      (item) => item.kind === "work",
    );

    if (!work) throw new Error("work not found");

    await estimates.saveItem("user-a", estimateId, work.sectionId, work.id, {
      name: work.name,
      unit: work.unit,
      quantityMilli: 20_000,
      unitPriceMinor: work.unitPriceMinor,
    });

    state = await procurement.listProcurementState("user-a", estimateId);
    expect(state.rows[0]).toMatchObject({
      status: "ordered",
      quantityMilli: 12_000,
    });

    const updated = await estimates.getEstimateForUser("user-a", estimateId);
    expect(
      updated?.sections[0]?.items.find((item) => item.kind === "material")
        ?.quantityMilli,
    ).toBe(23_100);
  });

  it("keeps a decision and its offers after the material line is deleted", async () => {
    const { estimateId, sectionId, lineId } = await estimateWithMaterial();

    await procurement.saveProcurementItem("user-a", estimateId, lineId, {
      status: "purchased",
      quantityMilli: null,
      supplier: null,
      note: "Куплено заранее",
    });
    await procurement.addProcurementOffer("user-a", estimateId, lineId, {
      supplier: "Стройбаза",
      priceMinor: 45_000,
      note: "",
    });

    expect(
      await estimates.deleteItem("user-a", estimateId, sectionId, lineId),
    ).toBe(true);

    const state = await procurement.listProcurementState("user-a", estimateId);
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({
      itemId: null,
      status: "purchased",
      snapshotName: "Керамогранит",
      note: "Куплено заранее",
    });
    expect(state.offers).toHaveLength(1);
    expect(state.offers[0]).toMatchObject({
      supplier: "Стройбаза",
      priceMinor: 45_000,
    });
  });

  it("refuses a work line and a foreign estimate", async () => {
    const { estimateId, workLineId } = await estimateWithMaterial();

    expect(
      await procurement.saveProcurementItem("user-a", estimateId, workLineId, {
        status: "ordered",
        quantityMilli: null,
        supplier: null,
        note: "",
      }),
    ).toBe("not_found");

    await seedUser("user-b");
    expect(
      await procurement.saveProcurementItem("user-b", estimateId, workLineId, {
        status: "ordered",
        quantityMilli: null,
        supplier: null,
        note: "",
      }),
    ).toBe("not_found");
    expect(
      await procurement.listProcurementState("user-b", estimateId),
    ).toEqual({ rows: [], offers: [] });
  });
});

describe("manual supplier offers", () => {
  it("adds, chooses and deletes an offer only for its owner", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();
    const added = await procurement.addProcurementOffer(
      "user-a",
      estimateId,
      lineId,
      { supplier: "Плитка-Плюс", priceMinor: 47_000, note: "Со склада" },
    );

    if (!added.ok) throw new Error("offer not added");

    let state = await procurement.listProcurementState("user-a", estimateId);
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]?.status).toBe("needed");
    expect(state.offers).toEqual([
      expect.objectContaining({
        id: added.id,
        supplier: "Плитка-Плюс",
        priceMinor: 47_000,
        note: "Со склада",
      }),
    ]);

    expect(
      await procurement.chooseProcurementOffer("user-a", estimateId, added.id),
    ).toBe(true);
    state = await procurement.listProcurementState("user-a", estimateId);
    expect(state.rows[0]?.supplier).toBe("Плитка-Плюс");

    await seedUser("user-b");
    expect(
      await procurement.deleteProcurementOffer("user-b", estimateId, added.id),
    ).toBe(false);
    expect(
      await procurement.chooseProcurementOffer("user-b", estimateId, added.id),
    ).toBe(false);

    expect(
      await procurement.deleteProcurementOffer("user-a", estimateId, added.id),
    ).toBe(true);
    state = await procurement.listProcurementState("user-a", estimateId);
    expect(state.offers).toEqual([]);
  });

  it("refuses an offer for a missing or work line", async () => {
    const { estimateId, workLineId } = await estimateWithMaterial();

    expect(
      await procurement.addProcurementOffer("user-a", estimateId, workLineId, {
        supplier: "Стройбаза",
        priceMinor: 1_000,
        note: "",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(
      await procurement.addProcurementOffer("user-a", estimateId, "missing", {
        supplier: "Стройбаза",
        priceMinor: 1_000,
        note: "",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("procurement catalogue", () => {
  it("reads a material line's live category and supplier", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();
    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const material = detail?.sections[0]?.items.find(
      (item) => item.id === lineId,
    );

    if (!material) throw new Error("material not found");

    const catalog = await procurement.loadProcurementCatalog("user-a", [
      material.materialPriceItemId,
      material.priceItemId,
    ]);

    expect(catalog.get(material.materialPriceItemId ?? "")).toEqual({
      category: "Плитка",
      supplier: "Стройбаза",
    });
  });
});
