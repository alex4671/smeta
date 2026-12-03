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

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import {
  action as aiAction,
  loader as aiLoader,
} from "../../app/routes/_app.estimates.ai";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let aiSchema: AiSchema;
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
): Promise<{ result?: unknown; thrown?: Response }> {
  const handler = action as RouteHandler;

  try {
    const result = await handler({
      request: new Request("http://localhost/estimates/ai", {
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
  overrides: Partial<
    import("../../app/lib/price-list/inputs").PriceItemInput
  > = {},
) {
  const result = await priceItems.createPriceItem("user-a", {
    kind: "work",
    name: "Шпаклёвка стен",
    unit: "м²",
    priceMinor: 30_000,
    costMinor: 12_000,
    category: "Отделка",
    sku: null,
    supplier: null,
    ...overrides,
  });

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

const DESCRIPTION =
  "Ремонт квартиры 60 м²: шпаклёвка стен 60 м², покраска стен 60 м², " +
  "укладка плитки 12 м².";

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceListSchema = await import("../../app/lib/db/price-list-schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(aiSchema.aiCall);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(priceListSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser("user-a");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("AI estimate route", () => {
  it("asks questions, then shows a priced preview and saves an edited draft", async () => {
    const itemId = await createPriceItem();

    await createPriceItem({
      name: "Покраска стен",
      priceMinor: 25_000,
      category: "Отделка",
    });

    const loaded = (await (aiLoader as RouteHandler)({
      request: new Request("http://localhost/estimates/ai"),
      params: {},
      context: {},
    })) as { quota?: unknown };

    expect(loaded.quota).toMatchObject({ limit: 3, used: 0 });

    const questions = await run(aiAction, {
      intent: "draft",
      description: DESCRIPTION,
    });
    const questionData = dataOf(questions.result);

    expect(questionData.stage).toBe("questions");
    expect(questionData.description).toBe(DESCRIPTION);
    expect((questionData.questions as string[]).length).toBeGreaterThanOrEqual(
      2,
    );

    const preview = await run(aiAction, {
      intent: "draft",
      description: DESCRIPTION,
      answers: "Площадь квартиры 60 м², стены и пол.",
    });
    const previewData = dataOf(preview.result);
    const lines = previewData.lines as Array<Record<string, unknown>>;

    expect(previewData.stage).toBe("draft");
    expect(previewData.quota).toMatchObject({ limit: 3, used: 1 });
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines[0]).toMatchObject({
      name: "Шпаклёвка стен",
      priceMinor: 30_000,
      source: "price_list",
    });

    const saved = await run(aiAction, {
      intent: "save",
      title: "Ремонт квартиры",
      lineCount: String(lines.length),
      "line-0-accepted": "1",
      "line-0-priceItemId": itemId,
      "line-0-kind": "work",
      "line-0-name": "Шпаклёвка стен",
      "line-0-unit": "м²",
      "line-0-quantity": "25",
      "line-0-price": "1",
      "line-0-section": "Отделка",
    });

    expect(saved.thrown?.status).toBe(302);

    const location = saved.thrown?.headers.get("location") ?? "";

    expect(location).toMatch(/^\/estimates\/[0-9a-f-]{36}$/);

    const estimateId = location.split("/").at(-1) ?? "";
    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail).toMatchObject({
      title: "Ремонт квартиры",
      status: "draft",
      sentAt: null,
    });
    expect(detail?.sections[0].items).toMatchObject([
      {
        name: "Шпаклёвка стен",
        quantityMilli: 25_000,
        unitPriceMinor: 30_000,
      },
    ]);
  });

  it("keeps the user's description when the provider fails", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
    vi.stubEnv("DEEPSEEK_BASE_URL", "https://llm.example/v1");
    vi.stubEnv("DEEPSEEK_MODEL", "test-model");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );

    const outcome = await run(aiAction, {
      intent: "draft",
      description: DESCRIPTION,
      answers: "Площадь 60 м².",
    });
    const payload = dataOf(outcome.result);

    expect(payload.stage).toBe("describe");
    expect(payload.error).toContain("текст сохранён");
    expect(payload.description).toBe(DESCRIPTION);
    expect(payload.answers).toBe("Площадь 60 м².");

    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ status: "error", charged: false });
  });

  it("rejects an unknown intent", async () => {
    const outcome = await run(aiAction, { intent: "delete-everything" });

    expect(
      (outcome.result as { init?: { status?: number } }).init?.status,
    ).toBe(400);
  });
});
