process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessionState = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
}));

vi.mock("../../app/lib/auth/session.server", () => ({
  optionalSession: async () => sessionState.session,
  requireUser: () => ({ id: "user-a" }),
}));

import { action as createAction } from "../../app/routes/audit._index";
import { loader as summaryLoader } from "../../app/routes/audit.$token";
import {
  action as fullAction,
  loader as fullLoader,
} from "../../app/routes/_app.audit.$token.full";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type AuditSchema = typeof import("../../app/lib/db/audit-schema");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let aiSchema: AiSchema;
let auditSchema: AuditSchema;

const DAY_MS = 24 * 60 * 60 * 1000;

type Handler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.set(name, value);

  return data;
}

async function run(
  handler: unknown,
  request: Request,
  params: Record<string, string> = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    return {
      result: await (handler as Handler)({
        request,
        params,
        context: {},
      }),
    };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedSubscription(userId: string) {
  const now = Date.now();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: "active",
    amountMinor: 149_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now - 10 * DAY_MS),
    currentPeriodEnd: new Date(now + 20 * DAY_MS),
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
  });
}

const TEXT = [
  "Работа; Ед.; Кол-во; Цена; Сумма",
  "Шпаклёвка стен; м²; 60; 500; 30000",
  "шпаклевка стен; м2; 10; 500; 6000",
  "Укладка плитки; м²; 12; 3000; 36000",
  "Керамогранит; м²; 12; 900; 10800",
  "Покраска стен; м²; 60; 250; 15000",
  "Итого: 90000",
].join("\n");

function createRequest(): Request {
  return new Request("http://localhost/audit", {
    method: "POST",
    body: form({ intent: "text", text: TEXT, title: "Смета подрядчика" }),
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  auditSchema = await import("../../app/lib/db/audit-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  const { resetRateLimits } =
    await import("../../app/lib/auth/rate-limit.server");

  resetRateLimits();
  sessionState.session = null;
  await db.delete(auditSchema.estimateAudit);
  await db.delete(aiSchema.aiCall);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
  await seedUser("user-a");
});

describe("public audit routes", () => {
  it("creates an anonymous summary, then gates the full report by tariff", async () => {
    const created = await run(createAction, createRequest());

    expect(created.thrown?.status).toBe(302);

    const location = created.thrown?.headers.get("location") ?? "";
    const token = location.split("/").at(-1) ?? "";

    expect(token.length).toBeGreaterThan(20);

    const summary = await run(
      summaryLoader,
      new Request("http://localhost/audit/" + token),
      {
        token,
      },
    );
    const payload = summary.result as Record<string, unknown>;

    expect(payload).toMatchObject({
      canFull: false,
      signedIn: false,
      title: "Смета подрядчика",
    });
    expect(payload.summary).toMatchObject({
      factCount: expect.any(Number),
      assumptionCount: expect.any(Number),
    });
    // The lead magnet is deterministic: no model call before sign-up.
    expect(await db.select().from(aiSchema.aiCall)).toHaveLength(0);

    sessionState.session = { user: { id: "user-a" } };
    const freeFull = await run(
      fullLoader,
      new Request("http://localhost/audit/" + token + "/full"),
      { token },
    );
    const freePayload = freeFull.result as Record<string, unknown>;

    expect(freePayload.paywall).not.toBeNull();
    expect(freePayload.report).toBeNull();

    await seedSubscription("user-a");

    const paidFull = await run(
      fullLoader,
      new Request("http://localhost/audit/" + token + "/full"),
      { token },
    );
    const paidPayload = paidFull.result as Record<string, unknown>;

    expect(paidPayload.paywall).toBeNull();
    expect(paidPayload.report).toMatchObject({
      facts: expect.any(Array),
      assumptions: expect.any(Array),
    });

    const generated = await run(
      fullAction,
      new Request("http://localhost/audit/" + token + "/full", {
        method: "POST",
        body: form({ intent: "generate" }),
      }),
      { token },
    );

    expect(generated.thrown?.status).toBe(302);

    const after = await run(
      fullLoader,
      new Request("http://localhost/audit/" + token + "/full"),
      { token },
    );
    const afterPayload = after.result as Record<string, unknown>;
    const afterReport = afterPayload.report as {
      questions: Array<{ text: string }>;
    };

    expect(afterPayload.generated).toBe(true);
    expect(afterReport.questions.length).toBeGreaterThan(0);
    expect(
      afterReport.questions.every((question) => !question.text.includes("₽")),
    ).toBe(true);
  });

  it("rate limits anonymous summary creation", async () => {
    for (let index = 0; index < 5; index += 1) {
      const created = await run(createAction, createRequest());

      expect(created.thrown?.status).toBe(302);
    }

    const blocked = await run(createAction, createRequest());

    expect(blocked.result).toMatchObject({
      init: { status: 429 },
      data: { error: expect.stringContaining("Слишком много") },
    });
  });

  it("rejects an unsupported PDF with an honest message", async () => {
    const upload = new FormData();

    upload.set("intent", "file");
    upload.set("title", "PDF");
    upload.set(
      "file",
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "smeta.pdf", {
        type: "application/pdf",
      }),
    );

    const result = await run(
      createAction,
      new Request("http://localhost/audit", { method: "POST", body: upload }),
    );

    expect(result.result).toMatchObject({
      init: { status: 400 },
      data: { error: expect.stringContaining("PDF") },
    });
  });
});
