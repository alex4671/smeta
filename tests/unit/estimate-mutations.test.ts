process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function ownedEstimate(userId = "user-a"): Promise<string> {
  return estimates.createEstimate(userId);
}

async function seedItem(
  estimateId: string,
  sectionId: string,
  overrides: Partial<{
    name: string;
    quantityMilli: number;
    unitPriceMinor: number;
    position: number;
  }> = {},
) {
  const id = randomUUID();

  await db.insert(estimatesSchema.estimateItem).values({
    id,
    sectionId,
    name: overrides.name ?? "Поклейка обоев",
    unit: "м²",
    quantityMilli: overrides.quantityMilli ?? 12_500,
    unitPriceMinor: overrides.unitPriceMinor ?? 10_000,
    position: overrides.position ?? 0,
  });

  void estimateId;

  return id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
});

describe("estimate meta", () => {
  it("saves every document field for the owner", async () => {
    await seedUser("user-a");
    const estimateId = await ownedEstimate();

    const ok = await estimates.updateEstimateMeta("user-a", estimateId, {
      title: "Ремонт квартиры",
      number: "12/2026",
      documentDate: new Date(Date.UTC(2026, 11, 2)),
      validUntil: new Date(Date.UTC(2027, 0, 15)),
      clientName: "Иван Петров",
      clientPhone: "+7 900 000-00-00",
      objectName: "Квартира на Ленина",
      address: "ул. Ленина, 1",
      note: "Цены действительны две недели.",
    });

    expect(ok).toBe(true);
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({
      title: "Ремонт квартиры",
      number: "12/2026",
      clientName: "Иван Петров",
      clientPhone: "+7 900 000-00-00",
      objectName: "Квартира на Ленина",
      address: "ул. Ленина, 1",
      note: "Цены действительны две недели.",
    });
  });

  it("refuses a foreign or unknown estimate", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const estimateId = await ownedEstimate();

    expect(
      await estimates.updateEstimateMeta("user-b", estimateId, {
        title: "Чужая",
        number: null,
        documentDate: null,
        validUntil: null,
        clientName: null,
        clientPhone: null,
        objectName: null,
        address: null,
        note: null,
      }),
    ).toBe(false);
    expect(
      await estimates.updateEstimateMeta("user-a", "missing", {
        title: "Нет",
        number: null,
        documentDate: null,
        validUntil: null,
        clientName: null,
        clientPhone: null,
        objectName: null,
        address: null,
        note: null,
      }),
    ).toBe(false);
  });

  it("applies one discount to the document subtotal", async () => {
    await seedUser("user-a");
    const estimateId = await ownedEstimate();
    const sectionId = await estimates.addSection(
      "user-a",
      estimateId,
      "Работы",
    );

    expect(sectionId).not.toBeNull();
    await estimates.addItem("user-a", estimateId, sectionId!, {
      name: "Поклейка",
      unit: "м²",
      quantityMilli: 10_000,
      unitPriceMinor: 1_000,
    });

    expect(
      await estimates.setEstimateAdjustment("user-a", estimateId, {
        kind: "discount",
        basisPoints: 1_000,
      }),
    ).toBe(true);

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail).toMatchObject({
      subtotalMinor: 10_000,
      adjustmentMinor: -1_000,
      totalMinor: 9_000,
      adjustment: { kind: "discount", basisPoints: 1_000 },
    });
  });

  it("refuses to change a foreign adjustment", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const estimateId = await ownedEstimate();

    expect(
      await estimates.setEstimateAdjustment("user-b", estimateId, {
        kind: "markup",
        basisPoints: 1_000,
      }),
    ).toBe(false);
  });
});

describe("sections", () => {
  it("adds, renames, reorders and deletes own sections", async () => {
    await seedUser("user-a");
    const estimateId = await ownedEstimate();

    const first = await estimates.addSection("user-a", estimateId, "Работы");
    const second = await estimates.addSection(
      "user-a",
      estimateId,
      "Материалы",
    );

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();

    expect(
      await estimates.renameSection("user-a", estimateId, second!, "Черновые"),
    ).toBe(true);
    expect(
      await estimates.moveSection("user-a", estimateId, second!, "up"),
    ).toBe(true);

    let detail = await estimates.getEstimateForUser("user-a", estimateId);
    expect(detail?.sections.map((section) => section.title)).toEqual([
      "Черновые",
      "Работы",
    ]);

    expect(await estimates.deleteSection("user-a", estimateId, first!)).toBe(
      true,
    );
    detail = await estimates.getEstimateForUser("user-a", estimateId);
    expect(detail?.sections.map((section) => section.title)).toEqual([
      "Черновые",
    ]);
  });

  it("treats a foreign or unknown section as missing", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const estimateId = await ownedEstimate();
    const sectionId = await estimates.addSection(
      "user-a",
      estimateId,
      "Работы",
    );

    expect(
      await estimates.addSection("user-b", estimateId, "Чужая"),
    ).toBeNull();
    expect(
      await estimates.renameSection("user-b", estimateId, sectionId!, "Чужая"),
    ).toBe(false);
    expect(
      await estimates.deleteSection("user-b", estimateId, sectionId!),
    ).toBe(false);
    expect(
      await estimates.moveSection("user-b", estimateId, sectionId!, "up"),
    ).toBe(false);
    expect(await estimates.deleteSection("user-a", estimateId, "missing")).toBe(
      false,
    );
  });
});

describe("items", () => {
  it("adds, saves, reorders, duplicates and deletes own items", async () => {
    await seedUser("user-a");
    const estimateId = await ownedEstimate();
    const sectionId = (await estimates.addSection(
      "user-a",
      estimateId,
      "Работы",
    ))!;

    const first = await estimates.addItem("user-a", estimateId, sectionId, {
      name: "Первая",
      unit: "шт.",
      quantityMilli: 1_000,
      unitPriceMinor: 500,
    });
    const second = await estimates.addItem("user-a", estimateId, sectionId, {
      name: "Вторая",
      unit: "м²",
      quantityMilli: 2_500,
      unitPriceMinor: 1_000,
    });

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();

    expect(
      await estimates.saveItem("user-a", estimateId, sectionId, second!, {
        name: "Вторая, правка",
        unit: "м",
        quantityMilli: 3_000,
        unitPriceMinor: 2_000,
      }),
    ).toBe(true);
    expect(
      await estimates.moveItem("user-a", estimateId, sectionId, second!, "up"),
    ).toBe(true);

    let detail = await estimates.getEstimateForUser("user-a", estimateId);
    expect(detail?.sections[0]?.items.map((item) => item.name)).toEqual([
      "Вторая, правка",
      "Первая",
    ]);
    expect(detail?.sections[0]?.items[0]).toMatchObject({
      unit: "м",
      quantityMilli: 3_000,
      unitPriceMinor: 2_000,
      totalMinor: 6_000,
    });

    const copy = await estimates.duplicateItem(
      "user-a",
      estimateId,
      sectionId,
      second!,
    );
    expect(copy).not.toBeNull();

    detail = await estimates.getEstimateForUser("user-a", estimateId);
    expect(detail?.sections[0]?.items.map((item) => item.name)).toEqual([
      "Вторая, правка",
      "Вторая, правка",
      "Первая",
    ]);

    expect(
      await estimates.deleteItem("user-a", estimateId, sectionId, first!),
    ).toBe(true);
    detail = await estimates.getEstimateForUser("user-a", estimateId);
    expect(detail?.sections[0]?.items.map((item) => item.name)).toEqual([
      "Вторая, правка",
      "Вторая, правка",
    ]);
  });

  it("treats a foreign or unknown item as missing in every mutation", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const estimateId = await ownedEstimate();
    const sectionId = (await estimates.addSection(
      "user-a",
      estimateId,
      "Работы",
    ))!;
    const itemId = await seedItem(estimateId, sectionId);
    const input = {
      name: "Чужая",
      unit: "шт.",
      quantityMilli: 1_000,
      unitPriceMinor: 100,
    };

    expect(
      await estimates.addItem("user-b", estimateId, sectionId, input),
    ).toBeNull();
    expect(
      await estimates.saveItem("user-b", estimateId, sectionId, itemId, input),
    ).toBe(false);
    expect(
      await estimates.deleteItem("user-b", estimateId, sectionId, itemId),
    ).toBe(false);
    expect(
      await estimates.moveItem("user-b", estimateId, sectionId, itemId, "up"),
    ).toBe(false);
    expect(
      await estimates.duplicateItem("user-b", estimateId, sectionId, itemId),
    ).toBeNull();
    expect(
      await estimates.saveItem(
        "user-a",
        estimateId,
        sectionId,
        "missing",
        input,
      ),
    ).toBe(false);

    const otherEstimate = await ownedEstimate();
    const otherSection = (await estimates.addSection(
      "user-a",
      otherEstimate,
      "Другая",
    ))!;

    // The item exists, but not inside the estimate the caller addressed.
    expect(
      await estimates.saveItem(
        "user-a",
        otherEstimate,
        otherSection,
        itemId,
        input,
      ),
    ).toBe(false);
  });
});

describe("duplicating an estimate", () => {
  it("copies the document fields, sections and items", async () => {
    await seedUser("user-a");
    const sourceId = await ownedEstimate();
    await estimates.updateEstimateMeta("user-a", sourceId, {
      title: "Смета на ремонт",
      number: "12/2026",
      documentDate: new Date(Date.UTC(2026, 11, 2)),
      validUntil: null,
      clientName: "Иван",
      clientPhone: "+7 900 000-00-00",
      objectName: "Квартира",
      address: "Ленина, 1",
      note: "Примечание",
    });
    const sectionId = (await estimates.addSection(
      "user-a",
      sourceId,
      "Работы",
    ))!;
    await estimates.addItem("user-a", sourceId, sectionId, {
      name: "Поклейка",
      unit: "м²",
      quantityMilli: 12_500,
      unitPriceMinor: 10_000,
    });
    await estimates.setEstimateAdjustment("user-a", sourceId, {
      kind: "markup",
      basisPoints: 500,
    });

    const copyId = await estimates.duplicateEstimate("user-a", sourceId);

    expect(copyId).not.toBeNull();
    expect(copyId).not.toBe(sourceId);

    const copy = await estimates.getEstimateForUser("user-a", copyId!);

    expect(copy).toMatchObject({
      title: "Смета на ремонт (копия)",
      number: "12/2026",
      clientName: "Иван",
      clientPhone: "+7 900 000-00-00",
      objectName: "Квартира",
      address: "Ленина, 1",
      note: "Примечание",
      adjustment: { kind: "markup", basisPoints: 500 },
      subtotalMinor: 125_000,
      totalMinor: 131_250,
    });
    expect(copy?.sections).toHaveLength(1);
    expect(copy?.sections[0]?.title).toBe("Работы");
    expect(copy?.sections[0]?.items).toHaveLength(1);
    expect(copy?.sections[0]?.items[0]).toMatchObject({
      name: "Поклейка",
      unit: "м²",
      quantityMilli: 12_500,
      unitPriceMinor: 10_000,
      totalMinor: 125_000,
    });
  });

  it("serialises concurrent duplicates at the last free slot", async () => {
    await seedUser("user-a");
    const sourceId = await ownedEstimate();
    await ownedEstimate();

    const results = await Promise.allSettled([
      estimates.duplicateEstimate("user-a", sourceId),
      estimates.duplicateEstimate("user-a", sourceId),
    ]);

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    expect(await estimates.listEstimates("user-a")).toHaveLength(3);
  });

  it("refuses a foreign or unknown estimate", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const estimateId = await ownedEstimate();

    expect(await estimates.duplicateEstimate("user-b", estimateId)).toBeNull();
    expect(await estimates.duplicateEstimate("user-a", "missing")).toBeNull();
  });
});
