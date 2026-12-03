process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceSchema = typeof import("../../app/lib/db/price-list-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type Packages = typeof import("../../app/lib/price-list/packages.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let priceSchema: PriceSchema;
let estimates: Estimates;
let priceItems: PriceItems;
let packages: Packages;

const WORK = {
  kind: "work" as const,
  name: "Укладка плитки",
  unit: "м²",
  priceMinor: 120_000,
  costMinor: 70_000,
  category: "Плитка",
  sku: null,
  supplier: null,
};

const MATERIAL = {
  kind: "material" as const,
  name: "Плитка",
  unit: "м²",
  priceMinor: 80_000,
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

async function estimateWithSection(userId = "user-a", title = "Работы") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, title);

  if (!sectionId) throw new Error("section not created");

  return { estimateId, sectionId };
}

async function createPriceItem(
  input: typeof WORK | typeof MATERIAL,
  userId = "user-a",
) {
  const result = await priceItems.createPriceItem(userId, input);

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

async function workWithMaterial(userId = "user-a") {
  const workId = await createPriceItem(WORK, userId);
  const materialId = await createPriceItem(MATERIAL, userId);
  const added = await priceItems.addWorkMaterial(userId, workId, {
    materialPriceItemId: materialId,
    normQuantityMilli: 1_100,
    wasteBasisPoints: 500,
    costMinor: null,
    supplier: null,
  });

  if (!added.ok) throw new Error("material not attached");

  return { workId, materialId };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceSchema = await import("../../app/lib/db/price-list-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");
  packages = await import("../../app/lib/price-list/packages.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(priceSchema.pricePackageItem);
  await db.delete(priceSchema.pricePackage);
  await db.delete(priceSchema.workMaterial);
  await db.delete(priceSchema.priceItem);
  await db.delete(authSchema.user);
});

describe("saving an estimate as a work package", () => {
  it("snapshots a section, including material links and visibility", async () => {
    await seedUser("user-a");
    const { workId } = await workWithMaterial();
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      workId,
    );

    const packageId = await packages.createPricePackageFromSection(
      "user-a",
      estimateId,
      sectionId,
      "Ванная под ключ",
    );

    expect(packageId).not.toBeNull();

    const detail = await packages.getPricePackageForUser("user-a", packageId!);

    expect(detail).toMatchObject({
      name: "Ванная под ключ",
      description: "",
      category: "",
    });
    expect(detail?.items).toHaveLength(2);
    expect(detail?.items[0]).toMatchObject({
      kind: "work",
      name: "Укладка плитки",
      unit: "м²",
      quantityMilli: 1_000,
      unitPriceMinor: 120_000,
      costPriceMinor: 70_000,
      clientVisible: true,
      priceItemId: workId,
    });
    expect(detail?.items[1]).toMatchObject({
      kind: "material",
      name: "Плитка",
      unitPriceMinor: 80_000,
      costPriceMinor: 50_000,
      normQuantityMilli: 1_100,
      wasteBasisPoints: 500,
    });
    expect(detail?.items[1]?.parentItemId).toBe(detail?.items[0]?.id);
  });

  it("keeps the package snapshot when the catalogue price changes or is archived", async () => {
    await seedUser("user-a");
    const workId = await createPriceItem(WORK);
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      workId,
    );

    const packageId = await packages.createPricePackageFromSection(
      "user-a",
      estimateId,
      sectionId,
      "Плитка",
    );

    await priceItems.updatePriceItem("user-a", workId, {
      ...WORK,
      priceMinor: 999_000,
      costMinor: 888_000,
    });
    await priceItems.setPriceItemArchived("user-a", workId, true);

    const detail = await packages.getPricePackageForUser("user-a", packageId!);

    expect(detail?.items[0]).toMatchObject({
      unitPriceMinor: 120_000,
      costPriceMinor: 70_000,
      archived: true,
    });
  });

  it("saves only selected lines and keeps the estimate order", async () => {
    await seedUser("user-a");
    const first = await createPriceItem(WORK);
    const second = await createPriceItem({
      ...WORK,
      name: "Штукатурка",
      unit: "м²",
      priceMinor: 60_000,
    });
    const third = await createPriceItem({
      ...WORK,
      name: "Грунтовка",
      unit: "м²",
      priceMinor: 10_000,
    });
    const { estimateId, sectionId } = await estimateWithSection();

    for (const id of [first, second, third]) {
      await estimates.insertPriceItemLine("user-a", estimateId, sectionId, id);
    }

    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const chosen = [
      detail!.sections[0]!.items[2]!.id,
      detail!.sections[0]!.items[0]!.id,
    ];

    const packageId = await packages.createPricePackageFromItems(
      "user-a",
      estimateId,
      chosen,
      "Выборочный пакет",
    );

    const saved = await packages.getPricePackageForUser("user-a", packageId!);

    expect(saved?.items.map((item) => item.name)).toEqual([
      "Укладка плитки",
      "Грунтовка",
    ]);
  });

  it("refuses a foreign estimate, section or selected line", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const foreign = await estimateWithSection("user-b");
    const workId = await createPriceItem(WORK);

    expect(
      await packages.createPricePackageFromSection(
        "user-a",
        foreign.estimateId,
        foreign.sectionId,
        "Чужое",
      ),
    ).toBeNull();

    const own = await estimateWithSection("user-a");
    const lineId = await estimates.insertPriceItemLine(
      "user-a",
      own.estimateId,
      own.sectionId,
      workId,
    );

    expect(
      await packages.createPricePackageFromSection(
        "user-a",
        own.estimateId,
        foreign.sectionId,
        "Чужое",
      ),
    ).toBeNull();
    expect(
      await packages.createPricePackageFromItems(
        "user-a",
        own.estimateId,
        [lineId!, "missing"],
        "Чужая строка",
      ),
    ).toBeNull();
  });
});

describe("the package catalogue", () => {
  it("creates, edits and removes package lines without touching estimates", async () => {
    await seedUser("user-a");
    const workId = await createPriceItem(WORK);
    const { estimateId, sectionId } = await estimateWithSection();

    const packageId = await packages.createPricePackage("user-a", {
      name: "Санузел",
      description: "Типовой набор",
      category: "Ванная",
      lines: [],
    });

    expect(
      await packages.addPricePackageLine("user-a", packageId, workId, 2_500),
    ).toBe(true);

    const detail = await packages.getPricePackageForUser("user-a", packageId);
    const lineId = detail!.items[0]!.id;

    expect(detail).toMatchObject({
      name: "Санузел",
      description: "Типовой набор",
      category: "Ванная",
    });
    expect(detail?.items[0]).toMatchObject({
      name: "Укладка плитки",
      quantityMilli: 2_500,
      unitPriceMinor: 120_000,
      priceItemId: workId,
    });

    await packages.insertPricePackage("user-a", estimateId, packageId, {
      sectionId,
    });

    expect(
      await packages.updatePricePackageLineQuantity(
        "user-a",
        packageId,
        lineId,
        5_000,
      ),
    ).toBe(true);
    expect(
      (await packages.getPricePackageForUser("user-a", packageId))?.items[0]
        ?.quantityMilli,
    ).toBe(5_000);
    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items[0]?.quantityMilli,
    ).toBe(2_500);

    expect(
      await packages.removePricePackageLine("user-a", packageId, lineId),
    ).toBe(true);
    expect(
      (await packages.getPricePackageForUser("user-a", packageId))?.items,
    ).toEqual([]);
  });

  it("answers a foreign or missing package as null", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const foreignId = await packages.createPricePackage("user-b", {
      name: "Чужой",
      description: "",
      category: "",
      lines: [],
    });

    expect(
      await packages.getPricePackageForUser("user-a", foreignId),
    ).toBeNull();
    expect(
      await packages.updatePricePackage("user-a", foreignId, {
        name: "Взлом",
        description: "",
        category: "",
      }),
    ).toBe(false);
    expect(await packages.deletePricePackage("user-a", foreignId)).toBe(false);
    expect(await packages.listPricePackages("user-a")).toEqual([]);
  });
});

describe("inserting a package into an estimate", () => {
  it("creates new line ids from the snapshot and does not mutate the package", async () => {
    await seedUser("user-a");
    const workId = await createPriceItem(WORK);
    const { estimateId, sectionId } = await estimateWithSection();

    const packageId = await packages.createPricePackage("user-a", {
      name: "Плитка",
      description: "",
      category: "",
      lines: [
        {
          priceItemId: workId,
          parentIndex: null,
          kind: "work",
          name: "Укладка плитки",
          unit: "м²",
          quantityMilli: 2_000,
          unitPriceMinor: 120_000,
          costPriceMinor: 70_000,
          normQuantityMilli: 0,
          wasteBasisPoints: 0,
          clientVisible: true,
        },
      ],
    });

    const before = await packages.getPricePackageForUser("user-a", packageId);
    const inserted = await packages.insertPricePackage(
      "user-a",
      estimateId,
      packageId,
      { sectionId },
    );

    expect(inserted?.ok).toBe(true);
    if (!inserted?.ok) throw new Error("not inserted");

    const line = (await estimates.getEstimateForUser("user-a", estimateId))
      ?.sections[0]?.items[0];

    expect(line).toMatchObject({
      id: inserted.itemIds[0],
      name: "Укладка плитки",
      unit: "м²",
      quantityMilli: 2_000,
      unitPriceMinor: 120_000,
      costPriceMinor: 70_000,
      kind: "work",
      priceItemId: workId,
    });
    expect(line?.id).not.toBe(before?.items[0]?.id);
    expect(await packages.getPricePackageForUser("user-a", packageId)).toEqual(
      before,
    );
  });

  it("uses the saved snapshot after the catalogue price changes or the item is archived", async () => {
    await seedUser("user-a");
    const workId = await createPriceItem(WORK);
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      workId,
    );
    const packageId = await packages.createPricePackageFromSection(
      "user-a",
      estimateId,
      sectionId,
      "Старая цена",
    );

    await priceItems.updatePriceItem("user-a", workId, {
      ...WORK,
      priceMinor: 500_000,
    });
    await priceItems.setPriceItemArchived("user-a", workId, true);

    const second = await estimates.addSection(
      "user-a",
      estimateId,
      "Второй раздел",
    );
    await packages.insertPricePackage("user-a", estimateId, packageId!, {
      sectionId: second!,
    });

    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[1]
        ?.items[0],
    ).toMatchObject({
      unitPriceMinor: 120_000,
      costPriceMinor: 70_000,
      priceItemId: workId,
    });
  });

  it("can insert into a new section and rebuilds work-material parent links", async () => {
    await seedUser("user-a");
    const { workId } = await workWithMaterial();
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      workId,
    );

    const packageId = await packages.createPricePackageFromSection(
      "user-a",
      estimateId,
      sectionId,
      "Ванная",
    );
    const inserted = await packages.insertPricePackage(
      "user-a",
      estimateId,
      packageId!,
      { newSectionTitle: "Ванная под ключ" },
    );

    expect(inserted?.ok).toBe(true);
    if (!inserted?.ok) throw new Error("not inserted");

    const sections = (await estimates.getEstimateForUser("user-a", estimateId))
      ?.sections;
    const target = sections?.find(
      (section) => section.id === inserted.sectionId,
    );

    expect(target?.title).toBe("Ванная под ключ");
    expect(target?.items).toHaveLength(2);
    expect(target?.items[1]).toMatchObject({
      kind: "material",
      name: "Плитка",
      parentItemId: target?.items[0]?.id,
      normQuantityMilli: 1_100,
      wasteBasisPoints: 500,
    });
    expect(target?.items[1]?.quantityMilli).toBe(1_155);
  });

  it("refuses a foreign package or estimate and writes nothing", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const foreignId = await packages.createPricePackage("user-b", {
      name: "Чужой",
      description: "",
      category: "",
      lines: [
        {
          priceItemId: null,
          parentIndex: null,
          kind: "free",
          name: "Строка",
          unit: "шт.",
          quantityMilli: 1_000,
          unitPriceMinor: 100,
          costPriceMinor: 0,
          normQuantityMilli: 0,
          wasteBasisPoints: 0,
          clientVisible: true,
        },
      ],
    });
    const { estimateId, sectionId } = await estimateWithSection();

    expect(
      await packages.insertPricePackage("user-a", estimateId, foreignId, {
        sectionId,
      }),
    ).toBeNull();
    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items,
    ).toEqual([]);

    const own = await packages.createPricePackage("user-a", {
      name: "Свой",
      description: "",
      category: "",
      lines: [],
    });

    expect(
      await packages.insertPricePackage("user-a", estimateId, own, {
        sectionId,
      }),
    ).toEqual({ ok: false, reason: "empty" });
  });

  it("does not enforce the free estimate limit at insertion", async () => {
    await seedUser("user-a");
    const first = await estimates.createEstimate("user-a");

    await estimates.createEstimate("user-a");
    await estimates.createEstimate("user-a");

    const packageId = await packages.createPricePackage("user-a", {
      name: "Пакет",
      description: "",
      category: "",
      lines: [
        {
          priceItemId: null,
          parentIndex: null,
          kind: "free",
          name: "Строка",
          unit: "шт.",
          quantityMilli: 1_000,
          unitPriceMinor: 100,
          costPriceMinor: 0,
          normQuantityMilli: 0,
          wasteBasisPoints: 0,
          clientVisible: true,
        },
      ],
    });
    const sectionId = await estimates.addSection("user-a", first, "Раздел");

    await expect(
      packages.insertPricePackage("user-a", first, packageId, {
        sectionId: sectionId!,
      }),
    ).resolves.toMatchObject({ ok: true });
  });
});
