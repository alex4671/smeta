process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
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
  action as salesAction,
  loader as salesLoader,
} from "../../app/routes/_app.sales";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type SalesSchema = typeof import("../../app/lib/db/sales-schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let salesSchema: SalesSchema;
let aiSchema: AiSchema;
let estimates: Estimates;
let statusServer: StatusServer;

type RouteHandler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.append(name, value);
  }

  return data;
}

async function runLoader(): Promise<Record<string, unknown>> {
  return (await (salesLoader as RouteHandler)({
    request: new Request("http://localhost/sales"),
    params: {},
    context: {},
  })) as Record<string, unknown>;
}

async function runAction(
  fields: Record<string, string>,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    return {
      result: await (salesAction as RouteHandler)({
        request: new Request("http://localhost/sales", {
          method: "POST",
          body: form(fields),
        }),
        params: {},
        context: {},
      }),
    };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

function statusOf(result: unknown): number {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

async function seedUser(id = "user-a") {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function viewedEstimate(
  userId = "user-a",
  title = "Ремонт кухни",
): Promise<string> {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await estimates.addItem(userId, estimateId, sectionId, {
    name: "Ремонт кухни",
    unit: "м²",
    quantityMilli: 1_000,
    unitPriceMinor: 12_000_000,
  });
  await statusServer.moveEstimateStatus(userId, estimateId, "send");
  await statusServer.moveEstimateStatus(userId, estimateId, "view");
  await db
    .update(estimatesSchema.estimate)
    .set({
      title,
      clientName: "Иван Петров",
      objectName: "Квартира на Ленина",
      clientPhone: "+7 900 111-22-33",
      viewedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    })
    .where(eq(estimatesSchema.estimate.id, estimateId));

  return estimateId;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  salesSchema = await import("../../app/lib/db/sales-schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  await db.delete(salesSchema.salesFollowUp);
  await db.delete(estimatesSchema.shareView);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(aiSchema.aiCall);
  await db.delete(authSchema.user);
  await seedUser();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sales panel route", () => {
  it("shows a viewed estimate with a ready message and the AI quota", async () => {
    const estimateId = await viewedEstimate();
    const data = await runLoader();
    const items = data.items as Array<Record<string, unknown>>;

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      estimateId,
      clientName: "Иван Петров",
      statusLabel: "Просмотрена",
    });
    expect(String(items[0].message)).toContain("120 000 ₽");
    expect(typeof items[0].requestId).toBe("string");
    expect(data.quota).toMatchObject({ limit: 3, used: 0, remaining: 3 });
  });

  it("marks a reminder as sent and removes the card on reload", async () => {
    const estimateId = await viewedEstimate();
    const loaded = await runLoader();
    const item = (loaded.items as Array<Record<string, unknown>>)[0];

    const sent = await runAction({
      intent: "send",
      estimateId,
      requestId: String(item.requestId),
      message: String(item.message),
      channel: "whatsapp",
      source: "template",
    });

    expect(statusOf(sent.result)).toBe(200);
    expect(dataOf(sent.result)).toMatchObject({ intent: "send" });
    expect(String(dataOf(sent.result).ok)).toContain("Напоминание учтено");
    expect(await runLoader()).toMatchObject({ items: [] });
  });

  it("returns the existing action for a repeated request id", async () => {
    const estimateId = await viewedEstimate();
    const loaded = await runLoader();
    const item = (loaded.items as Array<Record<string, unknown>>)[0];
    const fields = {
      intent: "send",
      estimateId,
      requestId: String(item.requestId),
      message: String(item.message),
      channel: "copy",
      source: "template",
    };
    const first = await runAction(fields);
    const second = await runAction(fields);

    expect(statusOf(first.result)).toBe(200);
    expect(statusOf(second.result)).toBe(200);
    expect((await db.select().from(salesSchema.salesFollowUp)).length).toBe(1);
  });

  it("records a dismissal and hides the card", async () => {
    const estimateId = await viewedEstimate();
    const loaded = await runLoader();
    const item = (loaded.items as Array<Record<string, unknown>>)[0];
    const dismissed = await runAction({
      intent: "dismiss",
      estimateId,
      requestId: String(item.requestId),
    });

    expect(statusOf(dismissed.result)).toBe(200);
    expect(await runLoader()).toMatchObject({ items: [] });
  });

  it("prepares an AI message and logs the call", async () => {
    const estimateId = await viewedEstimate();
    const generated = await runAction({ intent: "generate", estimateId });

    expect(statusOf(generated.result)).toBe(200);
    expect(dataOf(generated.result)).toMatchObject({
      intent: "generate",
      estimateId,
      source: "ai",
    });
    expect(String(dataOf(generated.result).message)).toContain("Иван Петров");
    expect(await db.select().from(aiSchema.aiCall)).toHaveLength(1);
  });

  it("answers 404 for a foreign estimate and 400 for a bad intent", async () => {
    await viewedEstimate();
    await seedUser("user-b");
    const foreign = await viewedEstimate("user-b", "Чужая смета");
    const refused = await runAction({
      intent: "send",
      estimateId: foreign,
      requestId: randomUUID(),
      message: "Текст",
      channel: "copy",
      source: "template",
    });

    expect(statusOf(refused.result)).toBe(404);

    const bad = await runAction({ intent: "dance", estimateId: foreign });

    expect(statusOf(bad.result)).toBe(400);
  });
});
