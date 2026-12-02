process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { action as editorAction } from "../../app/routes/_app.estimates.$id";
import { loader as editorLoader } from "../../app/routes/_app.estimates.$id";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let revisions: Revisions;

type RouteHandler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.append(name, value);
  }

  return data;
}

async function run(
  handler: unknown,
  fields: Record<string, string>,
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

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

function statusOf(result: unknown): number | undefined {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: id,
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function ownedEstimate(userId = "user-a") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  const itemId = await estimates.addItem(userId, estimateId, sectionId, {
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli: 10_000,
    unitPriceMinor: 100_000,
  });

  if (!itemId) throw new Error("item not created");

  return { estimateId, sectionId, itemId };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  revisions = await import("../../app/lib/estimates/revisions.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("editor revision intents", () => {
  it("saves, loads, compares and restores versions through the route", async () => {
    const { estimateId, sectionId, itemId } = await ownedEstimate();

    const saved = await run(
      editorAction,
      { intent: "save-revision", label: "Перед отправкой" },
      estimateId,
    );
    expect(saved.thrown).toBeUndefined();
    expect(dataOf(saved.result)).toMatchObject({ ok: "Версия сохранена." });

    const loaded = (await (editorLoader as RouteHandler)({
      request: new Request("http://localhost/estimates/" + estimateId),
      params: { id: estimateId },
      context: {},
    })) as { revisions: Array<{ id: string; number: number; note: string }> };

    expect(loaded.revisions).toHaveLength(1);
    expect(loaded.revisions[0]).toMatchObject({
      number: 1,
      note: "Перед отправкой",
    });

    await estimates.saveItem("user-a", estimateId, sectionId, itemId, {
      name: "Поклейка обоев",
      unit: "м²",
      quantityMilli: 20_000,
      unitPriceMinor: 100_000,
    });
    await run(editorAction, { intent: "save-revision" }, estimateId);

    const afterLoad = (await (editorLoader as RouteHandler)({
      request: new Request("http://localhost/estimates/" + estimateId),
      params: { id: estimateId },
      context: {},
    })) as { revisions: Array<{ id: string; number: number }> };

    const [after, before] = afterLoad.revisions;

    const compared = await run(
      editorAction,
      {
        intent: "compare-revisions",
        fromRevisionId: before!.id,
        toRevisionId: after!.id,
      },
      estimateId,
    );
    const comparison = dataOf(compared.result).comparison as {
      changedCount: number;
      totals: { delta: { totalMinor: number } };
    };

    expect(compared.thrown).toBeUndefined();
    expect(comparison.changedCount).toBe(1);
    expect(comparison.totals.delta.totalMinor).toBe(1_000_000);

    const restored = await run(
      editorAction,
      { intent: "restore-revision", revisionId: before!.id },
      estimateId,
    );

    expect(restored.thrown).toBeUndefined();
    expect(String(dataOf(restored.result).ok)).toContain(
      "Версия восстановлена",
    );

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.sections[0]?.items[0]?.quantityMilli).toBe(10_000);
    expect(detail?.totalMinor).toBe(1_000_000);
  });

  it("answers 404 for a foreign estimate and a foreign revision", async () => {
    const own = await ownedEstimate();
    const foreign = await ownedEstimate("user-b");
    const foreignRevision = await revisions.createEstimateRevision(
      "user-b",
      foreign.estimateId,
    );

    const foreignSave = await run(
      editorAction,
      { intent: "save-revision", label: "Чужая" },
      foreign.estimateId,
    );
    expect(foreignSave.thrown?.status).toBe(404);

    const foreignRestore = await run(
      editorAction,
      {
        intent: "restore-revision",
        revisionId: foreignRevision!.revision.id,
      },
      own.estimateId,
    );
    expect(foreignRestore.thrown?.status).toBe(404);

    const ownRevision = await revisions.createEstimateRevision(
      "user-a",
      own.estimateId,
    );
    const foreignCompare = await run(
      editorAction,
      {
        intent: "compare-revisions",
        fromRevisionId: ownRevision!.revision.id,
        toRevisionId: foreignRevision!.revision.id,
      },
      own.estimateId,
    );
    expect(foreignCompare.thrown?.status).toBe(404);

    let loaderError: Response | undefined;

    try {
      await (editorLoader as RouteHandler)({
        request: new Request(
          "http://localhost/estimates/" + foreign.estimateId,
        ),
        params: { id: foreign.estimateId },
        context: {},
      });
    } catch (error) {
      if (error instanceof Response) loaderError = error;
    }

    expect(loaderError?.status).toBe(404);
  });

  it("rejects comparing a version with itself and a missing id", async () => {
    const { estimateId } = await ownedEstimate();
    const saved = await revisions.createEstimateRevision("user-a", estimateId);

    const same = await run(
      editorAction,
      {
        intent: "compare-revisions",
        fromRevisionId: saved!.revision.id,
        toRevisionId: saved!.revision.id,
      },
      estimateId,
    );
    expect(statusOf(same.result)).toBe(400);

    const missing = await run(
      editorAction,
      { intent: "restore-revision" },
      estimateId,
    );
    expect(statusOf(missing.result)).toBe(400);
  });
});
