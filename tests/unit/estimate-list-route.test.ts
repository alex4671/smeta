process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { action, loader } from "../../app/routes/_app.estimates._index";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type Schema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");

let db: Db;
let schema: Schema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let statusServer: StatusServer;

type RouteHandler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

async function runAction(
  fields: Record<string, string>,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    const result = await (action as RouteHandler)({
      request: new Request("http://localhost/estimates", {
        method: "POST",
        body: form(fields),
      }),
      params: {},
      context: {},
    });

    return { result };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

async function runLoader(url: string): Promise<Record<string, unknown>> {
  return (await (loader as RouteHandler)({
    request: new Request("http://localhost" + url),
    params: {},
    context: {},
  })) as Record<string, unknown>;
}

function statusOf(result: unknown): number | undefined {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

async function seedUser(id: string) {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createEstimate(
  title: string,
  options: {
    userId?: string;
    status?: string;
    clientName?: string;
    totalMinor?: number;
  } = {},
): Promise<string> {
  const userId = options.userId ?? "user-a";
  const id = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId,
    title,
    status: options.status ?? "draft",
    clientName: options.clientName ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  if (options.totalMinor !== undefined) {
    const sectionId = randomUUID();

    await db.insert(estimatesSchema.estimateSection).values({
      id: sectionId,
      estimateId: id,
      title: "Работы",
      position: 0,
    });
    await db.insert(estimatesSchema.estimateItem).values({
      id: randomUUID(),
      sectionId,
      name: "Работа",
      unit: "шт.",
      quantityMilli: 1_000,
      unitPriceMinor: options.totalMinor,
      position: 0,
    });
  }

  return id;
}

type LoadedRow = { title: string; status: string; totalMinor: number };

function rowsOf(data: Record<string, unknown>): LoadedRow[] {
  return data.estimates as LoadedRow[];
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");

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

describe("estimate list loader", () => {
  it("searches by title and client on the server", async () => {
    await createEstimate("Ремонт кухни", { clientName: "Иван Петров" });
    await createEstimate("Ванная", { clientName: "Мария" });

    expect(rowsOf(await runLoader("/estimates?q=кухни"))).toMatchObject([
      { title: "Ремонт кухни" },
    ]);
    expect(rowsOf(await runLoader("/estimates?q=петров"))).toMatchObject([
      { title: "Ремонт кухни" },
    ]);
  });

  it("filters by status and archive scope", async () => {
    await createEstimate("Черновик");
    await createEstimate("Отправлена", { status: "sent" });
    const archived = await createEstimate("Архив");
    await statusServer.moveEstimateStatus("user-a", archived, "archive");

    expect(rowsOf(await runLoader("/estimates"))).toHaveLength(2);
    expect(rowsOf(await runLoader("/estimates?status=sent"))).toMatchObject([
      { title: "Отправлена", status: "sent" },
    ]);
    expect(rowsOf(await runLoader("/estimates?scope=archived"))).toMatchObject([
      { title: "Архив", status: "archived" },
    ]);
    expect(rowsOf(await runLoader("/estimates?scope=all"))).toHaveLength(3);
  });

  it("sorts by amount and pages the result", async () => {
    await createEstimate("Дешёвая", { totalMinor: 100_000 });
    await createEstimate("Дорогая", { totalMinor: 300_000 });
    await createEstimate("Средняя", { totalMinor: 200_000 });

    expect(
      rowsOf(await runLoader("/estimates?sort=amount")).map((row) => row.title),
    ).toEqual(["Дорогая", "Средняя", "Дешёвая"]);

    for (let index = 0; index < 21; index += 1) {
      await createEstimate("Дополнительная " + index);
    }

    const second = await runLoader("/estimates?page=2");

    expect(dataOfPage(second).page).toBe(2);
    expect(rowsOf(second).length).toBe(4);
  });

  it("never returns another user's estimate", async () => {
    await createEstimate("Своя");
    await createEstimate("Чужая", { userId: "user-b" });

    expect(
      rowsOf(await runLoader("/estimates")).map((row) => row.title),
    ).toEqual(["Своя"]);
    expect(rowsOf(await runLoader("/estimates?q=чужая"))).toEqual([]);
  });

  it("exposes the active filters and the empty-state flag", async () => {
    const unfiltered = await runLoader("/estimates");
    const filtered = await runLoader("/estimates?q=нет&status=sent");

    expect(unfiltered).toMatchObject({
      filtered: false,
      total: 0,
      page: 1,
      pageCount: 0,
    });
    expect(filtered).toMatchObject({ filtered: true, total: 0 });
  });
});

function dataOfPage(data: Record<string, unknown>): { page: number } {
  return data as unknown as { page: number };
}

describe("estimate list archive action", () => {
  it("archives and restores without deleting", async () => {
    const id = await createEstimate("Смета");

    expect(
      (await runAction({ intent: "archive", estimateId: id })).result,
    ).toBeDefined();
    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "archived",
    });

    expect(
      (await runAction({ intent: "unarchive", estimateId: id })).result,
    ).toBeDefined();
    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "draft",
    });
  });

  it("answers 404 for a foreign estimate and does not move it", async () => {
    const foreign = await createEstimate("Чужая", { userId: "user-b" });

    expect(
      (await runAction({ intent: "archive", estimateId: foreign })).thrown
        ?.status,
    ).toBe(404);
    expect(await estimates.getEstimateForUser("user-b", foreign)).toMatchObject(
      {
        status: "draft",
      },
    );
  });

  it("reports an invalid transition with a clear message", async () => {
    const id = await createEstimate("Смета");
    await statusServer.moveEstimateStatus("user-a", id, "archive");

    const outcome = await runAction({ intent: "archive", estimateId: id });

    expect(statusOf(outcome.result)).toBe(409);
    expect(dataOf(outcome.result).error).toContain("нельзя");
    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "archived",
    });
  });

  it("keeps the existing delete flow", async () => {
    const id = await createEstimate("Смета");

    expect(
      (await runAction({ intent: "delete", estimateId: id })).result,
    ).toBeDefined();
    expect(await estimates.getEstimateForUser("user-a", id)).toBeNull();
  });

  it("rejects an unknown intent with 400", async () => {
    expect(statusOf((await runAction({ intent: "nope" })).result)).toBe(400);
  });
});
