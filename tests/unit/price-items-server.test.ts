process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type PriceItemInput = import("../../app/lib/price-list/inputs").PriceItemInput;

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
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

async function create(userId: string, input: Partial<PriceItemInput> = {}) {
  const result = await priceItems.createPriceItem(userId, {
    ...TILE,
    ...input,
  });

  if (!result.ok) throw new Error("unexpected " + result.reason);

  return result.id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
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

describe("price item catalogue", () => {
  it("creates a position and lists it for its owner", async () => {
    await seedUser("user-a");
    await seedUser("user-b");

    const id = await create("user-a");

    expect(await priceItems.listPriceItems("user-a")).toMatchObject([
      {
        id,
        kind: "work",
        name: "Укладка плитки",
        unit: "м²",
        priceMinor: 120_000,
        costMinor: 70_000,
        category: "Плитка",
        sku: "A-12",
        supplier: "Стройбаза",
        favorite: false,
        archivedAt: null,
        usageCount: 0,
      },
    ]);
    expect(await priceItems.listPriceItems("user-b")).toEqual([]);
    expect(await priceItems.getPriceItemForUser("user-b", id)).toBeNull();
  });

  it("refuses a duplicate of the same kind and unit regardless of case and spacing", async () => {
    await seedUser("user-a");
    await create("user-a");

    const duplicate = await priceItems.createPriceItem("user-a", {
      ...TILE,
      name: "  укладка   ПЛИТКИ ",
    });

    expect(duplicate).toEqual({ ok: false, reason: "duplicate" });
    expect(await priceItems.listPriceItems("user-a")).toHaveLength(1);
  });

  it("allows the same name for another kind, another unit or another owner", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    await create("user-a");

    expect(
      await priceItems.createPriceItem("user-a", { ...TILE, kind: "material" }),
    ).toMatchObject({ ok: true });
    expect(
      await priceItems.createPriceItem("user-a", { ...TILE, unit: "шт." }),
    ).toMatchObject({ ok: true });
    expect(await priceItems.createPriceItem("user-b", TILE)).toMatchObject({
      ok: true,
    });
  });

  it("updates a position and keeps the deduplication rule on save", async () => {
    await seedUser("user-a");
    const id = await create("user-a");
    await create("user-a", { name: "Штукатурка стен", unit: "м²" });

    expect(
      await priceItems.updatePriceItem("user-a", id, {
        ...TILE,
        name: "ШТУКАТУРКА   стен",
      }),
    ).toEqual({ ok: false, reason: "duplicate" });

    expect(
      await priceItems.updatePriceItem("user-a", id, {
        ...TILE,
        name: "Укладка керамогранита",
        priceMinor: 150_000,
      }),
    ).toEqual({ ok: true });

    expect(await priceItems.getPriceItemForUser("user-a", id)).toMatchObject({
      name: "Укладка керамогранита",
      priceMinor: 150_000,
    });
  });

  it("never updates a foreign or missing position", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const id = await create("user-a");

    expect(await priceItems.updatePriceItem("user-b", id, TILE)).toBeNull();
    expect(
      await priceItems.updatePriceItem("user-a", "missing", TILE),
    ).toBeNull();
    expect(await priceItems.setPriceItemFavorite("user-b", id, true)).toBe(
      false,
    );
    expect(await priceItems.setPriceItemArchived("user-b", id, true)).toBe(
      false,
    );
    expect(await priceItems.getPriceItemForUser("user-a", id)).toMatchObject({
      favorite: false,
      archivedAt: null,
    });
  });
});

describe("price item list filters", () => {
  beforeEach(async () => {
    await seedUser("user-a");
    await create("user-a", { name: "Укладка плитки", category: "Плитка" });
    await create("user-a", {
      kind: "material",
      name: "Клей плиточный",
      unit: "мешок",
      category: "Смеси",
    });
    await create("user-a", {
      name: "Поклейка обоев",
      unit: "м²",
      category: "Отделка",
    });
  });

  it("filters by kind and category", async () => {
    const materials = await priceItems.listPriceItems("user-a", {
      kind: "material",
    });
    const finishes = await priceItems.listPriceItems("user-a", {
      category: "Отделка",
    });

    expect(materials.map((item) => item.name)).toEqual(["Клей плиточный"]);
    expect(finishes.map((item) => item.name)).toEqual(["Поклейка обоев"]);
  });

  it("searches name and category without case", async () => {
    const found = await priceItems.listPriceItems("user-a", {
      search: "ПЛИТ",
    });

    const names = found.map((item) => item.name);

    expect(names).toHaveLength(2);
    expect(names).toContain("Клей плиточный");
    expect(names).toContain("Укладка плитки");
  });

  it("puts favourites first and filters them", async () => {
    const items = await priceItems.listPriceItems("user-a");
    const oboi = items.find((item) => item.name === "Поклейка обоев");

    expect(
      await priceItems.setPriceItemFavorite("user-a", oboi!.id, true),
    ).toBe(true);

    const favorites = await priceItems.listPriceItems("user-a", {
      favoritesOnly: true,
    });

    expect(favorites.map((item) => item.name)).toEqual(["Поклейка обоев"]);
    expect((await priceItems.listPriceItems("user-a"))[0]?.name).toBe(
      "Поклейка обоев",
    );
  });

  it("lists the distinct non-empty categories", async () => {
    await create("user-a", {
      name: "Плинтус",
      unit: "м.п.",
      category: "",
    });

    expect(await priceItems.listPriceItemCategories("user-a")).toEqual([
      "Отделка",
      "Плитка",
      "Смеси",
    ]);
  });
});

describe("price item archive", () => {
  it("hides an archived position by default but keeps it readable", async () => {
    await seedUser("user-a");
    const id = await create("user-a");

    expect(await priceItems.setPriceItemArchived("user-a", id, true)).toBe(
      true,
    );

    expect(await priceItems.listPriceItems("user-a")).toEqual([]);
    expect(
      await priceItems.listPriceItems("user-a", { search: "плитка" }),
    ).toEqual([]);
    expect(await priceItems.getPriceItemForUser("user-a", id)).toMatchObject({
      archivedAt: expect.any(Date),
    });
    expect(
      await priceItems.listPriceItems("user-a", { includeArchived: true }),
    ).toHaveLength(1);

    expect(await priceItems.setPriceItemArchived("user-a", id, false)).toBe(
      true,
    );
    expect(await priceItems.listPriceItems("user-a")).toHaveLength(1);
  });
});

describe("bulk price editing", () => {
  it("changes the price and category of every selected owned position", async () => {
    await seedUser("user-a");
    const first = await create("user-a", { name: "Укладка плитки" });
    const second = await create("user-a", {
      name: "Поклейка обоев",
      unit: "м²",
    });

    expect(
      await priceItems.bulkUpdatePriceItems("user-a", [first, second], {
        priceMinor: 99_000,
        category: "Отделка",
      }),
    ).toBe(2);

    expect(await priceItems.listPriceItems("user-a")).toMatchObject([
      { name: "Поклейка обоев", priceMinor: 99_000, category: "Отделка" },
      { name: "Укладка плитки", priceMinor: 99_000, category: "Отделка" },
    ]);
  });

  it("refuses the whole batch when one id belongs to another user", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const own = await create("user-a");
    const foreign = await create("user-b");

    expect(
      await priceItems.bulkUpdatePriceItems("user-a", [own, foreign], {
        priceMinor: 1,
      }),
    ).toBeNull();
    expect(await priceItems.getPriceItemForUser("user-a", own)).toMatchObject({
      priceMinor: 120_000,
    });
  });
});
