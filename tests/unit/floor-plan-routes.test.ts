process.env.DATABASE_URL = ":memory:";

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { memoryStorageReset } from "../helpers/memory-storage";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

vi.mock("../../app/lib/photos/storage.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/photos/storage.server")
    >();
  const memory = await import("../helpers/memory-storage");

  return {
    ...actual,
    saveUploadBytes: memory.memorySaveUploadBytes,
    readUploadBytes: memory.memoryReadUploadBytes,
    deleteUploadBytes: memory.memoryDeleteUploadBytes,
    savePhotoBytes: memory.memorySaveUploadBytes,
    readPhotoBytes: memory.memoryReadUploadBytes,
    deletePhotoBytes: memory.memoryDeleteUploadBytes,
  };
});

import {
  action as indexAction,
  loader as indexLoader,
} from "../../app/routes/_app.floor-plans._index";
import {
  action as detailAction,
  loader as detailLoader,
} from "../../app/routes/_app.floor-plans.$id";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type FloorPlanSchema = typeof import("../../app/lib/db/floor-plan-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");

let db: Db;
let authSchema: AuthSchema;
let aiSchema: AiSchema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let floorPlanSchema: FloorPlanSchema;
let estimates: Estimates;
let priceItems: PriceItems;

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);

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
  params: Record<string, string> = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  return runBody(handler, form(fields), params);
}

async function runBody(
  handler: unknown,
  body: FormData,
  params: Record<string, string> = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    const result = await (handler as RouteHandler)({
      request: new Request("http://localhost/floor-plans", {
        method: "POST",
        body,
      }),
      params,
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
  return (result as { init?: { status?: number } }).init?.status;
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createPlan() {
  const uploaded = await runBody(
    indexAction,
    (() => {
      const data = form({ intent: "upload", title: "Квартира" });

      data.set(
        "file",
        new File([PNG_BYTES], "plan.png", { type: "image/png" }),
      );

      return data;
    })(),
  );

  const location = uploaded.thrown?.headers.get("location") ?? "";
  const planId = location.split("/").at(-1) ?? "";

  if (!planId) throw new Error("plan not created");

  return planId;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceListSchema = await import("../../app/lib/db/price-list-schema");
  floorPlanSchema = await import("../../app/lib/db/floor-plan-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  memoryStorageReset();
  await db.delete(floorPlanSchema.floorRoom);
  await db.delete(floorPlanSchema.floorPlan);
  await db.delete(aiSchema.aiCall);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(priceListSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  vi.stubEnv("AI_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("floor-plan routes", () => {
  it("uploads a plan and redirects to the room editor", async () => {
    const planId = await createPlan();
    const loaded = (await (indexLoader as RouteHandler)({
      request: new Request("http://localhost/floor-plans"),
      params: {},
      context: {},
    })) as { plans: Array<{ id: string; fileName: string | null }> };

    expect(loaded.plans).toMatchObject([{ id: planId, fileName: "plan.png" }]);

    const detail = (await (detailLoader as RouteHandler)({
      request: new Request("http://localhost/floor-plans/" + planId),
      params: { id: planId },
      context: {},
    })) as {
      plan: { title: string };
      rooms: unknown[];
      fileUrl: string;
      quota: { limit: number };
    };

    expect(detail.plan.title).toBe("Квартира");
    expect(detail.rooms).toEqual([]);
    expect(detail.fileUrl).toBe("/floor-plans/" + planId + "/file");
    expect(detail.quota).toMatchObject({ limit: 3, used: 0 });
  });

  it("starts a plan without a file and rejects an unknown intent", async () => {
    const created = await run(indexAction, { intent: "create" });

    expect(created.thrown?.status).toBe(302);
    expect(created.thrown?.headers.get("location")).toMatch(
      /^\/floor-plans\/[0-9a-f-]{36}$/,
    );

    const unknown = await run(indexAction, { intent: "delete-everything" });

    expect(statusOf(unknown.result)).toBe(400);
  });

  it("saves rooms, then creates a draft estimate from them", async () => {
    const planId = await createPlan();

    const saved = await run(
      detailAction,
      {
        intent: "save-rooms",
        roomCount: "2",
        "room-0-name": "Гостиная",
        "room-0-area": "20",
        "room-0-doors": "1",
        "room-0-windows": "1",
        "room-1-name": "Кухня",
        "room-1-area": "10,5",
        "room-1-windows": "1",
      },
      { id: planId },
    );

    expect(dataOf(saved.result)).toMatchObject({ ok: "Комнаты сохранены: 2." });

    const work = await priceItems.createPriceItem("user-a", {
      kind: "work",
      name: "Шпаклёвка стен",
      unit: "м²",
      priceMinor: 30_000,
      costMinor: 12_000,
      category: "Отделка",
      sku: null,
      supplier: null,
    });

    if (!work.ok) throw new Error("work not created");

    const created = await run(
      detailAction,
      { intent: "create-estimate", workId: work.id },
      { id: planId },
    );
    const location = created.thrown?.headers.get("location") ?? "";

    expect(created.thrown?.status).toBe(302);
    expect(location).toMatch(/^\/estimates\/[0-9a-f-]{36}$/);

    const estimateId = location.split("/").at(-1) ?? "";
    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail).toMatchObject({ status: "draft", sentAt: null });
    expect(detail?.sections.map((section) => section.title)).toEqual([
      "Гостиная",
      "Кухня",
    ]);
    expect(detail?.sections[0].items[0]).toMatchObject({
      name: "Шпаклёвка стен",
      quantityMilli: 20_000,
      unitPriceMinor: 30_000,
    });
  });

  it("reports that recognition is unavailable and keeps the page usable", async () => {
    const planId = await createPlan();
    const parsed = await run(detailAction, { intent: "parse" }, { id: planId });
    const payload = dataOf(parsed.result);

    expect(statusOf(parsed.result)).toBe(200);
    expect(payload.error).toContain("не читает");
    expect(payload.quota).toMatchObject({ used: 0 });
    expect(await db.select().from(aiSchema.aiCall)).toEqual([]);
  });

  it("rejects a broken room row with a row number", async () => {
    const planId = await createPlan();
    const saved = await run(
      detailAction,
      {
        intent: "save-rooms",
        roomCount: "1",
        "room-0-name": "Кухня",
        "room-0-area": "abc",
      },
      { id: planId },
    );

    expect(statusOf(saved.result)).toBe(400);
    expect(dataOf(saved.result).error).toContain("Комната 1");
  });

  it("returns 404 for a foreign or missing plan", async () => {
    const missing = await runBody(detailAction, form({ intent: "parse" }), {
      id: "missing",
    });

    expect(missing.thrown?.status).toBe(404);

    const loaded = await (detailLoader as RouteHandler)({
      request: new Request("http://localhost/floor-plans/missing"),
      params: { id: "missing" },
      context: {},
    }).catch((error: unknown) => error);

    expect(loaded).toBeInstanceOf(Response);
    expect((loaded as Response).status).toBe(404);
  });
});
