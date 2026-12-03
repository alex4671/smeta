process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type Schema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type ListQueryModule = typeof import("../../app/lib/estimates/list-query");
type EstimateListQuery =
  import("../../app/lib/estimates/list-query").EstimateListQuery;
type EstimateListSort =
  import("../../app/lib/estimates/list-query").EstimateListSort;

let db: Db;
let schema: Schema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let listQuery: ListQueryModule;

const DAY = 24 * 60 * 60 * 1000;

async function seedUser(id: string) {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

type SeedOptions = {
  id?: string;
  userId?: string;
  title?: string;
  number?: string | null;
  status?: string;
  clientName?: string | null;
  objectName?: string | null;
  createdAt?: Date;
  adjustmentKind?: "none" | "discount" | "markup";
  adjustmentBasisPoints?: number;
};

async function seedEstimate(options: SeedOptions = {}): Promise<string> {
  const id = options.id ?? randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId ?? "user-a",
    title: options.title ?? "Смета",
    number: options.number ?? null,
    status: options.status ?? "draft",
    clientName: options.clientName ?? null,
    objectName: options.objectName ?? null,
    createdAt: options.createdAt ?? new Date(),
    updatedAt: options.createdAt ?? new Date(),
    adjustmentKind: options.adjustmentKind ?? "none",
    adjustmentBasisPoints: options.adjustmentBasisPoints ?? 0,
  });

  return id;
}

/** One section with one line: quantity 1 × price, so the total is the price. */
async function seedTotal(estimateId: string, totalMinor: number) {
  const sectionId = randomUUID();

  await db.insert(estimatesSchema.estimateSection).values({
    id: sectionId,
    estimateId,
    title: "Работы",
    position: 0,
  });
  await db.insert(estimatesSchema.estimateItem).values({
    id: randomUUID(),
    sectionId,
    name: "Работа",
    unit: "шт.",
    quantityMilli: 1_000,
    unitPriceMinor: totalMinor,
    position: 0,
  });
}

function query(overrides: Partial<EstimateListQuery> = {}) {
  return { ...listQuery.DEFAULT_ESTIMATE_LIST_QUERY, ...overrides };
}

async function titles(sort: EstimateListSort): Promise<string[]> {
  const page = await estimates.listEstimatePage("user-a", query({ sort }));

  return page.items.map((item) => item.title);
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  listQuery = await import("../../app/lib/estimates/list-query");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(schema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("estimate list paging", () => {
  it("returns twenty rows per page and a SQL total for thirty estimates", async () => {
    const base = Date.UTC(2026, 0, 1);

    for (let index = 0; index < 30; index += 1) {
      await seedEstimate({
        title: `Смета ${index}`,
        createdAt: new Date(base + index * 60_000),
      });
    }

    const first = await estimates.listEstimatePage("user-a", query());

    expect(first.total).toBe(30);
    expect(first.page).toBe(1);
    expect(first.pageSize).toBe(20);
    expect(first.pageCount).toBe(2);
    expect(first.items).toHaveLength(20);
    expect(first.items[0]?.title).toBe("Смета 29");
    expect(first.items[19]?.title).toBe("Смета 10");

    const second = await estimates.listEstimatePage(
      "user-a",
      query({ page: 2 }),
    );

    expect(second.items).toHaveLength(10);
    expect(second.items[0]?.title).toBe("Смета 9");
    expect(second.items[9]?.title).toBe("Смета 0");
  });

  it("clamps a page beyond the last one instead of showing an empty list", async () => {
    await seedEstimate({ title: "Одна" });

    const page = await estimates.listEstimatePage(
      "user-a",
      query({ page: 99 }),
    );

    expect(page.page).toBe(1);
    expect(page.pageCount).toBe(1);
    expect(page.items).toHaveLength(1);
  });

  it("has an empty page shape for no matches", async () => {
    const page = await estimates.listEstimatePage("user-a", query());

    expect(page).toMatchObject({ total: 0, page: 1, pageCount: 0 });
    expect(page.items).toEqual([]);
  });
});

describe("estimate list totals", () => {
  it("sums lines in SQL and applies the document adjustment", async () => {
    const plain = await seedEstimate({ title: "Без скидки" });
    await seedTotal(plain, 100_000);

    const discounted = await seedEstimate({
      title: "Со скидкой",
      adjustmentKind: "discount",
      adjustmentBasisPoints: 1_000,
    });
    await seedTotal(discounted, 100_000);

    const marked = await seedEstimate({
      title: "С наценкой",
      adjustmentKind: "markup",
      adjustmentBasisPoints: 1_250,
    });
    await seedTotal(marked, 100_000);

    const page = await estimates.listEstimatePage("user-a", query());
    const byTitle = new Map(
      page.items.map((item) => [item.title, item.totalMinor]),
    );

    expect(byTitle.get("Без скидки")).toBe(100_000);
    expect(byTitle.get("Со скидкой")).toBe(90_000);
    expect(byTitle.get("С наценкой")).toBe(112_500);

    // The detail page uses the shared arithmetic; the SQL aggregate must not
    // drift from it.
    expect(
      (await estimates.getEstimateForUser("user-a", discounted))?.totalMinor,
    ).toBe(90_000);
  });

  it("counts sections without loading their lines", async () => {
    const id = await seedEstimate({ title: "Три раздела" });

    for (let position = 0; position < 3; position += 1) {
      await db.insert(estimatesSchema.estimateSection).values({
        id: randomUUID(),
        estimateId: id,
        title: "Раздел " + position,
        position,
      });
    }

    expect(
      (await estimates.listEstimatePage("user-a", query())).items[0],
    ).toMatchObject({ sectionCount: 3, totalMinor: 0 });
  });

  it("excludes hidden lines from the SQL total, matching the editor", async () => {
    const id = await seedEstimate({ title: "hidden line total" });
    const sectionId = randomUUID();

    await db.insert(estimatesSchema.estimateSection).values({
      id: sectionId,
      estimateId: id,
      title: "section",
      position: 0,
    });
    await db.insert(estimatesSchema.estimateItem).values([
      {
        id: randomUUID(),
        sectionId,
        name: "visible",
        unit: "pcs",
        quantityMilli: 1_000,
        unitPriceMinor: 100_000,
        position: 0,
      },
      {
        id: randomUUID(),
        sectionId,
        name: "hidden",
        unit: "pcs",
        quantityMilli: 1_000,
        unitPriceMinor: 500_000,
        clientVisible: false,
        position: 1,
      },
    ]);

    const page = await estimates.listEstimatePage("user-a", query());

    expect(page.items[0]?.totalMinor).toBe(100_000);
    expect((await estimates.getEstimateForUser("user-a", id))?.totalMinor).toBe(
      100_000,
    );
  });
});

describe("estimate list search", () => {
  it("finds by title, number, client and object without regard to case", async () => {
    await seedEstimate({
      title: "Ремонт кухни",
      number: "12/2026",
      clientName: "Иван Петров",
      objectName: "Квартира на Ленина",
    });

    for (const term of ["ремонт", "Ремонт", "12/2026", "петров", "ЛЕНИНА"]) {
      const page = await estimates.listEstimatePage(
        "user-a",
        query({ search: term }),
      );

      expect({ term, total: page.total }).toEqual({ term, total: 1 });
    }

    expect(
      (
        await estimates.listEstimatePage(
          "user-a",
          query({ search: "нет такого" }),
        )
      ).total,
    ).toBe(0);
  });

  it("searches only the owner's rows", async () => {
    await seedEstimate({ title: "Своя смета" });
    await seedEstimate({ userId: "user-b", title: "Чужая смета" });

    expect(
      (await estimates.listEstimatePage("user-a", query({ search: "чужая" })))
        .total,
    ).toBe(0);
    expect((await estimates.listEstimatePage("user-a", query())).total).toBe(1);
  });
});

describe("estimate list filters", () => {
  it("filters by status and archive scope", async () => {
    await seedEstimate({ title: "Черновик 1" });
    await seedEstimate({ title: "Черновик 2" });
    await seedEstimate({ title: "Отправлена", status: "sent" });
    await seedEstimate({ title: "Архив", status: "archived" });

    const active = await estimates.listEstimatePage("user-a", query());

    expect(active.total).toBe(3);
    expect(active.items.map((item) => item.title)).not.toContain("Архив");

    expect(
      (await estimates.listEstimatePage("user-a", query({ status: "sent" })))
        .total,
    ).toBe(1);

    expect(
      (await estimates.listEstimatePage("user-a", query({ scope: "archived" })))
        .items,
    ).toMatchObject([{ title: "Архив", status: "archived" }]);

    expect(
      (await estimates.listEstimatePage("user-a", query({ scope: "all" })))
        .total,
    ).toBe(4);

    expect(
      (
        await estimates.listEstimatePage(
          "user-a",
          query({ status: "archived", scope: "active" }),
        )
      ).total,
    ).toBe(1);
    // A live status inside the archive scope is empty, not a silently
    // ignored scope.
    expect(
      (
        await estimates.listEstimatePage(
          "user-a",
          query({ status: "draft", scope: "archived" }),
        )
      ).total,
    ).toBe(0);
  });

  it("reads a legacy unknown status as a live draft", async () => {
    await seedEstimate({ title: "Старая", status: "negotiation" });

    const page = await estimates.listEstimatePage("user-a", query());

    expect(page.items).toMatchObject([{ title: "Старая", status: "draft" }]);
  });

  it("filters by an inclusive creation date range", async () => {
    await seedEstimate({
      title: "Январь",
      createdAt: new Date(Date.UTC(2026, 0, 10)),
    });
    await seedEstimate({
      title: "Февраль",
      createdAt: new Date(Date.UTC(2026, 1, 10)),
    });
    await seedEstimate({
      title: "Март",
      createdAt: new Date(Date.UTC(2026, 2, 10)),
    });

    const february = await estimates.listEstimatePage(
      "user-a",
      query({ from: "2026-02-01", to: "2026-02-28" }),
    );

    expect(february.items.map((item) => item.title)).toEqual(["Февраль"]);

    const sameDay = await estimates.listEstimatePage(
      "user-a",
      query({ from: "2026-02-10", to: "2026-02-10" }),
    );

    expect(sameDay.items.map((item) => item.title)).toEqual(["Февраль"]);
  });
});

describe("estimate list sorting", () => {
  it("sorts newest, oldest, by amount and by workflow status", async () => {
    const base = Date.UTC(2026, 0, 1);
    const cheap = await seedEstimate({
      title: "Дешёвая",
      status: "sent",
      createdAt: new Date(base),
    });
    const expensive = await seedEstimate({
      title: "Дорогая",
      status: "approved",
      createdAt: new Date(base + DAY),
    });
    const middle = await seedEstimate({
      title: "Средняя",
      status: "draft",
      createdAt: new Date(base + 2 * DAY),
    });

    await seedTotal(cheap, 100_000);
    await seedTotal(expensive, 300_000);
    await seedTotal(middle, 200_000);

    expect(await titles("newest")).toEqual(["Средняя", "Дорогая", "Дешёвая"]);
    expect(await titles("oldest")).toEqual(["Дешёвая", "Дорогая", "Средняя"]);
    expect(await titles("amount")).toEqual(["Дорогая", "Средняя", "Дешёвая"]);
    expect(await titles("status")).toEqual(["Средняя", "Дешёвая", "Дорогая"]);
  });
});

describe("legacy list API", () => {
  it("still returns every owned estimate, including archived, newest first", async () => {
    await seedEstimate({
      title: "Старая",
      createdAt: new Date(Date.UTC(2026, 0, 1)),
    });
    await seedEstimate({
      title: "Новая",
      status: "archived",
      createdAt: new Date(Date.UTC(2026, 0, 2)),
    });
    await seedEstimate({ userId: "user-b", title: "Чужая" });

    expect(await estimates.listEstimates("user-a")).toMatchObject([
      { title: "Новая", status: "archived" },
      { title: "Старая", status: "draft" },
    ]);
  });
});
