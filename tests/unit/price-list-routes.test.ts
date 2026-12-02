process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { action as editorAction } from "../../app/routes/_app.estimates.$id";
import { action as listAction } from "../../app/routes/_app.price-list._index";
import { action as editAction } from "../../app/routes/_app.price-list.$id";
import { action as newAction } from "../../app/routes/_app.price-list.new";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let priceItems: PriceItems;

type RouteHandler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      data.append(name, entry);
    }
  }

  return data;
}

async function run(
  action: unknown,
  fields: Record<string, string | string[]>,
  options: { url?: string; params?: Record<string, string> } = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  const handler = action as RouteHandler;

  try {
    const result = await handler({
      request: new Request(options.url ?? "http://localhost/price-list", {
        method: "POST",
        body: form(fields),
      }),
      params: options.params ?? {},
      context: {},
    });

    return { result };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

function statusOf(result: unknown): number | undefined {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createPriceItem(
  userId = "user-a",
  overrides: Partial<
    import("../../app/lib/price-list/inputs").PriceItemInput
  > = {},
) {
  const result = await priceItems.createPriceItem(userId, {
    kind: "work",
    name: "Укладка плитки",
    unit: "м²",
    priceMinor: 120_000,
    costMinor: 70_000,
    category: "Плитка",
    sku: null,
    supplier: null,
    ...overrides,
  });

  if (!result.ok) throw new Error("not created");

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
  await seedUser("user-a");
});

describe("price list route", () => {
  it("toggles a favourite and archives a position", async () => {
    const id = await createPriceItem();

    const favorite = await run(listAction, {
      intent: "favorite",
      id,
      favorite: "1",
    });
    expect(favorite.result).toBeDefined();
    expect(await priceItems.getPriceItemForUser("user-a", id)).toMatchObject({
      favorite: true,
    });

    await run(listAction, { intent: "archive", id });
    expect(await priceItems.listPriceItems("user-a")).toEqual([]);
    expect(
      await priceItems.listPriceItems("user-a", { includeArchived: true }),
    ).toHaveLength(1);

    await run(listAction, { intent: "unarchive", id });
    expect(await priceItems.listPriceItems("user-a")).toHaveLength(1);
  });

  it("applies a bulk price and category", async () => {
    const first = await createPriceItem();
    const second = await createPriceItem("user-a", {
      name: "Поклейка обоев",
      category: "Отделка",
    });

    await run(listAction, {
      intent: "bulk-update",
      ids: [first, second],
      price: "990",
      category: "Работы",
    });

    expect(await priceItems.listPriceItems("user-a")).toMatchObject([
      { priceMinor: 99_000, category: "Работы" },
      { priceMinor: 99_000, category: "Работы" },
    ]);
  });

  it("answers 404 when a bulk batch contains a foreign id", async () => {
    const own = await createPriceItem();
    await seedUser("user-b");
    const foreign = await createPriceItem("user-b");

    const outcome = await run(listAction, {
      intent: "bulk-update",
      ids: [own, foreign],
      price: "1",
    });

    expect(outcome.thrown?.status).toBe(404);
    expect(await priceItems.getPriceItemForUser("user-a", own)).toMatchObject({
      priceMinor: 120_000,
    });
  });

  it("rejects an unknown intent with 400", async () => {
    const outcome = await run(listAction, { intent: "nope" });

    expect(statusOf(outcome.result)).toBe(400);
  });
});

describe("price item create route", () => {
  it("creates a position and redirects to the catalogue", async () => {
    const outcome = await run(newAction, {
      intent: "create",
      kind: "work",
      name: "Укладка плитки",
      unit: "м²",
      price: "1200",
      cost: "700",
      category: "Плитка",
      sku: "",
      supplier: "",
    });

    expect(outcome.thrown?.status).toBe(302);
    expect(outcome.thrown?.headers.get("location")).toBe("/price-list");
    expect(await priceItems.listPriceItems("user-a")).toMatchObject([
      { name: "Укладка плитки", priceMinor: 120_000 },
    ]);
  });

  it("reports a duplicate instead of creating a second row", async () => {
    await createPriceItem();

    const outcome = await run(newAction, {
      intent: "create",
      kind: "work",
      name: "  укладка ПЛИТКИ ",
      unit: "м²",
      price: "1200",
      cost: "700",
      category: "Плитка",
    });

    expect(statusOf(outcome.result)).toBe(400);
    expect(dataOf(outcome.result).error).toContain("уже есть");
    expect(await priceItems.listPriceItems("user-a")).toHaveLength(1);
  });
});

describe("price item edit route", () => {
  it("saves the owner's position", async () => {
    const id = await createPriceItem();

    const outcome = await run(
      editAction,
      {
        intent: "save",
        kind: "material",
        name: "Керамогранит",
        unit: "м²",
        price: "2500",
        cost: "1800",
        category: "Плитка",
      },
      { url: "http://localhost/price-list/" + id, params: { id } },
    );

    expect(outcome.thrown).toBeUndefined();
    expect(await priceItems.getPriceItemForUser("user-a", id)).toMatchObject({
      kind: "material",
      name: "Керамогранит",
      priceMinor: 250_000,
      costMinor: 180_000,
    });
  });

  it("answers a foreign position with 404", async () => {
    await seedUser("user-b");
    const foreign = await createPriceItem("user-b");

    const outcome = await run(
      editAction,
      {
        intent: "save",
        kind: "work",
        name: "Чужая",
        unit: "шт.",
        price: "1",
      },
      {
        url: "http://localhost/price-list/" + foreign,
        params: { id: foreign },
      },
    );

    expect(outcome.thrown?.status).toBe(404);
  });
});

async function estimateWithSection() {
  const estimateId = await estimates.createEstimate("user-a");
  const sectionId = await estimates.addSection("user-a", estimateId, "Работы");

  return { estimateId, sectionId: sectionId! };
}

describe("inserting from the editor route", () => {
  it("inserts the picked position into the chosen section", async () => {
    const priceItemId = await createPriceItem();
    const { estimateId, sectionId } = await estimateWithSection();

    const outcome = await run(
      editorAction,
      { intent: "insert-price-item", sectionId, priceItemId },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown).toBeUndefined();

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.sections[0]?.items[0]).toMatchObject({
      name: "Укладка плитки",
      unitPriceMinor: 120_000,
      quantityMilli: 1_000,
      priceItemId,
    });
  });

  it("answers a foreign price item with 404 and writes no line", async () => {
    await seedUser("user-b");
    const foreign = await createPriceItem("user-b");
    const { estimateId, sectionId } = await estimateWithSection();

    const outcome = await run(
      editorAction,
      { intent: "insert-price-item", sectionId, priceItemId: foreign },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown?.status).toBe(404);
    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items,
    ).toEqual([]);
  });
});
