process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { seedProPlan } from "./plan-fixture";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { action as editorAction } from "../../app/routes/_app.estimates.$id";
import { action as priceItemAction } from "../../app/routes/_app.price-list.$id";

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
      request: new Request(options.url ?? "http://localhost/estimates/x", {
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

function statusOf(result: unknown): number | undefined {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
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
  userId: string,
  overrides: Partial<
    import("../../app/lib/price-list/inputs").PriceItemInput
  > = {},
) {
  const result = await priceItems.createPriceItem(userId, {
    kind: "work",
    name: "Укладка плитки",
    unit: "м²",
    priceMinor: 150_000,
    costMinor: 80_000,
    category: "Плитка",
    sku: null,
    supplier: null,
    ...overrides,
  });

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

async function estimateWithSection() {
  const estimateId = await estimates.createEstimate("user-a");
  const sectionId = await estimates.addSection("user-a", estimateId, "Санузел");

  if (!sectionId) throw new Error("section not created");

  return { estimateId, sectionId };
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
  await seedProPlan(db, "user-a");
});

describe("editor material intents", () => {
  it("inserts a work together with its materials from the price list", async () => {
    const workId = await createPriceItem("user-a");
    const materialId = await createPriceItem("user-a", {
      kind: "material",
      name: "Керамогранит",
      priceMinor: 90_000,
      costMinor: 50_000,
    });
    await priceItems.addWorkMaterial("user-a", workId, {
      materialPriceItemId: materialId,
      normQuantityMilli: 1_050,
      wasteBasisPoints: 1_000,
      costMinor: null,
      supplier: null,
    });
    const { estimateId, sectionId } = await estimateWithSection();

    const outcome = await run(
      editorAction,
      { intent: "insert-price-item", sectionId, priceItemId: workId },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown).toBeUndefined();

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.sections[0]?.items).toHaveLength(2);
    expect(detail?.sections[0]?.items[1]).toMatchObject({
      kind: "material",
      name: "Керамогранит",
      materialPriceItemId: materialId,
      quantityMilli: 1_155,
    });
    expect(detail?.subtotalMinor).toBe(253_950);
  });

  it("attaches a material to an existing work line", async () => {
    const materialId = await createPriceItem("user-a", {
      kind: "material",
      name: "Керамогранит",
      priceMinor: 90_000,
      costMinor: 50_000,
    });
    const { estimateId, sectionId } = await estimateWithSection();
    const workLineId = await estimates.addItem(
      "user-a",
      estimateId,
      sectionId,
      {
        name: "Укладка плитки",
        unit: "м²",
        quantityMilli: 4_000,
        unitPriceMinor: 150_000,
        costPriceMinor: 80_000,
      },
    );

    const outcome = await run(
      editorAction,
      {
        intent: "attach-material",
        sectionId,
        itemId: workLineId ?? "",
        materialPriceItemId: materialId,
        norm: "1,5",
        waste: "10",
      },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown).toBeUndefined();

    const material = (await estimates.getEstimateForUser("user-a", estimateId))
      ?.sections[0]?.items[1];

    expect(material).toMatchObject({
      kind: "material",
      parentItemId: workLineId,
      normQuantityMilli: 1_500,
      wasteBasisPoints: 1_000,
      quantityMilli: 6_600,
    });
  });

  it("answers a foreign material with 404 and writes no line", async () => {
    await seedUser("user-b");
    const foreign = await createPriceItem("user-b", {
      kind: "material",
      name: "Чужой материал",
    });
    const { estimateId, sectionId } = await estimateWithSection();
    const workLineId = await estimates.addItem(
      "user-a",
      estimateId,
      sectionId,
      {
        name: "Работа",
        unit: "шт.",
        quantityMilli: 1_000,
        unitPriceMinor: 100,
      },
    );

    const outcome = await run(
      editorAction,
      {
        intent: "attach-material",
        sectionId,
        itemId: workLineId ?? "",
        materialPriceItemId: foreign,
        norm: "1",
        waste: "0",
      },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown?.status).toBe(404);
    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items,
    ).toHaveLength(1);
  });

  it("hides a material through save-item and keeps its cost", async () => {
    const workId = await createPriceItem("user-a");
    const materialId = await createPriceItem("user-a", {
      kind: "material",
      name: "Керамогранит",
      priceMinor: 90_000,
      costMinor: 50_000,
    });
    await priceItems.addWorkMaterial("user-a", workId, {
      materialPriceItemId: materialId,
      normQuantityMilli: 1_050,
      wasteBasisPoints: 1_000,
      costMinor: null,
      supplier: null,
    });
    const { estimateId, sectionId } = await estimateWithSection();
    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      workId,
    );
    const materialLine = (
      await estimates.getEstimateForUser("user-a", estimateId)
    )?.sections[0]?.items[1];

    const outcome = await run(
      editorAction,
      {
        intent: "save-item",
        sectionId,
        itemId: materialLine?.id ?? "",
        name: materialLine?.name ?? "",
        unit: materialLine?.unit ?? "",
        quantity: "1,155",
        unitPrice: "900",
        cost: "500",
        norm: "1,05",
        waste: "10",
        clientVisible: "0",
      },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown).toBeUndefined();

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.sections[0]?.items[1]?.clientVisible).toBe(false);
    expect(detail?.subtotalMinor).toBe(150_000);
    expect(detail?.costMinor).toBe(137_750);
    expect(detail?.marginMinor).toBe(12_250);
  });

  it("rejects a negative or oversized norm with 400", async () => {
    const { estimateId, sectionId } = await estimateWithSection();
    const workLineId = await estimates.addItem(
      "user-a",
      estimateId,
      sectionId,
      {
        name: "Работа",
        unit: "шт.",
        quantityMilli: 1_000,
        unitPriceMinor: 100,
      },
    );

    const negative = await run(
      editorAction,
      {
        intent: "attach-material",
        sectionId,
        itemId: workLineId ?? "",
        materialPriceItemId: "whatever",
        norm: "-1",
        waste: "0",
      },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );
    const waste = await run(
      editorAction,
      {
        intent: "attach-material",
        sectionId,
        itemId: workLineId ?? "",
        materialPriceItemId: "whatever",
        norm: "1",
        waste: "150",
      },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(statusOf(negative.result)).toBe(400);
    expect(statusOf(waste.result)).toBe(400);
  });
});

describe("price list work materials", () => {
  it("adds and removes a material link", async () => {
    const workId = await createPriceItem("user-a");
    const materialId = await createPriceItem("user-a", {
      kind: "material",
      name: "Керамогранит",
    });

    const added = await run(
      priceItemAction,
      {
        intent: "add-material",
        materialPriceItemId: materialId,
        norm: "1,05",
        waste: "10",
        cost: "",
        supplier: "",
      },
      { url: "http://localhost/price-list/" + workId, params: { id: workId } },
    );

    expect(added.thrown).toBeUndefined();
    expect(await priceItems.listWorkMaterials("user-a", workId)).toMatchObject([
      {
        materialPriceItemId: materialId,
        normQuantityMilli: 1_050,
        wasteBasisPoints: 1_000,
      },
    ]);

    const linkId = (await priceItems.listWorkMaterials("user-a", workId))[0]
      ?.id;

    const removed = await run(
      priceItemAction,
      { intent: "remove-material", materialLinkId: linkId ?? "" },
      { url: "http://localhost/price-list/" + workId, params: { id: workId } },
    );

    expect(removed.thrown).toBeUndefined();
    expect(await priceItems.listWorkMaterials("user-a", workId)).toEqual([]);
  });

  it("reports a duplicate link instead of creating a second row", async () => {
    const workId = await createPriceItem("user-a");
    const materialId = await createPriceItem("user-a", {
      kind: "material",
      name: "Керамогранит",
    });
    await priceItems.addWorkMaterial("user-a", workId, {
      materialPriceItemId: materialId,
      normQuantityMilli: 1_000,
      wasteBasisPoints: 0,
      costMinor: null,
      supplier: null,
    });

    const outcome = await run(
      priceItemAction,
      {
        intent: "add-material",
        materialPriceItemId: materialId,
        norm: "2",
        waste: "0",
      },
      { url: "http://localhost/price-list/" + workId, params: { id: workId } },
    );

    expect(statusOf(outcome.result)).toBe(400);
    expect(dataOf(outcome.result).error).toContain("уже добавлен");
    expect(await priceItems.listWorkMaterials("user-a", workId)).toHaveLength(
      1,
    );
  });

  it("answers a foreign material with 404", async () => {
    const workId = await createPriceItem("user-a");
    await seedUser("user-b");
    const foreign = await createPriceItem("user-b", {
      kind: "material",
      name: "Чужой материал",
    });

    const outcome = await run(
      priceItemAction,
      {
        intent: "add-material",
        materialPriceItemId: foreign,
        norm: "1",
        waste: "0",
      },
      { url: "http://localhost/price-list/" + workId, params: { id: workId } },
    );

    expect(outcome.thrown?.status).toBe(404);
  });
});
