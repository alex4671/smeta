process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { seedProPlan } from "./plan-fixture";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { buildEstimatePdfView } from "../../app/lib/estimates/pdf-view";
import {
  action as editorAction,
  loader as editorLoader,
} from "../../app/routes/_app.estimates.$id";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type MaterialActuals =
  typeof import("../../app/lib/estimates/material-actuals.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let priceItems: PriceItems;
let actuals: MaterialActuals;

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
  handler: unknown,
  fields: Record<string, string | string[]>,
  estimateId: string,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    const result = await (handler as RouteHandler)({
      request: new Request("http://localhost/estimates/" + estimateId, {
        method: "POST",
        body: form(fields),
      }),
      params: { id: estimateId },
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

async function estimateWithMaterial(userId = "user-a") {
  const materialId = await createPriceItem(
    userId,
    "material",
    "Керамогранит",
    90_000,
    50_000,
  );
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Санузел");

  if (!sectionId) throw new Error("section not created");

  const lineId = await estimates.insertPriceItemLine(
    userId,
    estimateId,
    sectionId,
    materialId,
  );

  if (!lineId) throw new Error("line not inserted");

  return { estimateId, sectionId, lineId };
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
  await seedProPlan(db, "user-a");
});

function factFields(
  estimateId: string,
  lineId: string,
  overrides: Record<string, string> = {},
) {
  return {
    intent: "add-material-fact",
    itemId: lineId,
    amount: "500",
    spentAt: "2026-12-03",
    supplier: "Стройбаза",
    comment: "Плитка",
    ...overrides,
  };
}

describe("editor material-fact intents", () => {
  it("records a fact and shows it with the recalculated margin", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();

    const outcome = await run(
      editorAction,
      factFields(estimateId, lineId, {
        amount: "123 456,78",
        supplier: "Факт-Поставщик-19",
      }),
      estimateId,
    );

    expect(outcome.thrown).toBeUndefined();
    expect(dataOf(outcome.result)).toMatchObject({
      ok: "Факт расхода записан.",
    });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const view = await (editorLoader as RouteHandler)({
      request: new Request("http://localhost/estimates/" + estimateId),
      params: { id: estimateId },
      context: {},
    });
    const facts = (view as { materialFacts: Record<string, unknown> })
      .materialFacts;

    expect(facts.hasFacts).toBe(true);
    expect(facts.rows).toEqual([
      expect.objectContaining({
        amountLabel: "123 456,78 ₽",
        supplier: "Факт-Поставщик-19",
        itemLabel: "Керамогранит",
      }),
    ]);
    expect(facts.summary).toMatchObject({
      materialPlanLabel: "500 ₽",
      factCostLabel: "123 456,78 ₽",
      marginLabel: expect.stringContaining("−"),
      negative: true,
      factOverPlan: true,
    });

    // The client object keeps its own price; the fact is an owner-only row.
    expect(detail?.totalMinor).toBe(90_000);
    expect(detail?.costMinor).toBe(50_000);
  });

  it("rejects an empty or zero amount and writes nothing", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();

    for (const amount of ["", "0"]) {
      const outcome = await run(
        editorAction,
        factFields(estimateId, lineId, { amount }),
        estimateId,
      );

      expect(statusOf(outcome.result)).toBe(400);
    }

    expect(await actuals.listMaterialActuals("user-a", estimateId)).toEqual([]);
  });

  it("rejects a work line with a clear message", async () => {
    const workId = await createPriceItem(
      "user-a",
      "work",
      "Укладка плитки",
      150_000,
      80_000,
    );
    const { estimateId, sectionId } = await estimateWithMaterial();
    const workLineId = await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      workId,
    );

    const outcome = await run(
      editorAction,
      factFields(estimateId, workLineId ?? ""),
      estimateId,
    );

    expect(statusOf(outcome.result)).toBe(400);
    expect(dataOf(outcome.result).error).toContain("только на материал");
    expect(await actuals.listMaterialActuals("user-a", estimateId)).toEqual([]);
  });

  it("answers a foreign estimate with 404 and writes nothing", async () => {
    await seedUser("user-b");
    const foreign = await estimateWithMaterial("user-b");

    const outcome = await run(
      editorAction,
      factFields(foreign.estimateId, foreign.lineId),
      foreign.estimateId,
    );

    expect(outcome.thrown?.status).toBe(404);
    expect(
      await actuals.listMaterialActuals("user-b", foreign.estimateId),
    ).toEqual([]);
  });

  it("deletes an owned fact and refuses a foreign one", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();
    const seeded = await actuals.addMaterialActual("user-a", estimateId, {
      itemId: lineId,
      amountMinor: 60_000,
      spentAt: new Date(Date.UTC(2026, 11, 3)),
      supplier: null,
      comment: "",
    });

    if (!seeded.ok) throw new Error("fact not added");

    const missing = await run(
      editorAction,
      { intent: "delete-material-fact", actualId: "missing-actual" },
      estimateId,
    );

    expect(missing.thrown?.status).toBe(404);

    const own = await run(
      editorAction,
      { intent: "delete-material-fact", actualId: seeded.id },
      estimateId,
    );

    expect(own.thrown).toBeUndefined();
    expect(await actuals.listMaterialActuals("user-a", estimateId)).toEqual([]);
  });
});

describe("the client document with recorded facts", () => {
  it("never carries a supplier, a fact amount or the margin", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();
    await actuals.addMaterialActual("user-a", estimateId, {
      itemId: lineId,
      amountMinor: 12_345_678,
      spentAt: new Date(Date.UTC(2026, 11, 3)),
      supplier: "Факт-Поставщик-19",
      comment: "Секретная закупка",
    });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const view = buildEstimatePdfView(detail!, null);
    const serialised = JSON.stringify(view);

    expect(serialised).not.toContain("Факт-Поставщик-19");
    expect(serialised).not.toContain("Секретная закупка");
    expect(serialised).not.toContain("123 456,78");
    expect(serialised).not.toContain("costPriceMinor");
    expect(serialised).not.toContain("marginMinor");
  });
});
