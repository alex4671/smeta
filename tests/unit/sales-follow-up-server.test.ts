process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { AiProvider } from "../../app/lib/ai/provider";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PaymentsSchema = typeof import("../../app/lib/db/payments-schema");
type SalesSchema = typeof import("../../app/lib/db/sales-schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type FollowUps = typeof import("../../app/lib/sales/follow-up.server");
type FollowUpAi = typeof import("../../app/lib/sales/ai.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let paymentsSchema: PaymentsSchema;
let salesSchema: SalesSchema;
let aiSchema: AiSchema;
let estimates: Estimates;
let statusServer: StatusServer;
let share: Share;
let followUps: FollowUps;
let followUpAi: FollowUpAi;

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedUser(id = "user-a") {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

type ViewedOptions = {
  title?: string;
  clientName?: string | null;
  objectName?: string | null;
  clientPhone?: string | null;
  viewedAgoMs?: number;
  withLink?: boolean;
};

async function viewedEstimate(options: ViewedOptions = {}): Promise<string> {
  const estimateId = await estimates.createEstimate("user-a");
  const sectionId = await estimates.addSection("user-a", estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await estimates.addItem("user-a", estimateId, sectionId, {
    name: "Ремонт кухни",
    unit: "м²",
    quantityMilli: 1_000,
    unitPriceMinor: 12_000_000,
  });
  await statusServer.moveEstimateStatus("user-a", estimateId, "send");
  await statusServer.moveEstimateStatus("user-a", estimateId, "view");

  const viewedAt = new Date(Date.now() - (options.viewedAgoMs ?? 3 * DAY_MS));

  await db
    .update(estimatesSchema.estimate)
    .set({
      title: options.title ?? "Ремонт кухни",
      clientName: options.clientName ?? "Иван Петров",
      objectName: options.objectName ?? "Квартира на Ленина",
      clientPhone: options.clientPhone ?? "+7 900 111-22-33",
      viewedAt,
    })
    .where(eq(estimatesSchema.estimate.id, estimateId));

  if (options.withLink) {
    const issued = await share.issueShareLink("user-a", estimateId);

    if (!issued) throw new Error("share link not issued");
  }

  return estimateId;
}

function fakeProvider(overrides: Partial<AiProvider> = {}): AiProvider {
  return {
    id: "local",
    model: "fake-model",
    draftEstimate: async () => ({
      title: "",
      questions: [],
      lines: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    }),
    parsePriceList: async () => ({ supported: false, reason: "later" }),
    auditEstimate: async () => ({ supported: false, reason: "later" }),
    parseFloorPlan: async () => ({ supported: false, reason: "later" }),
    draftSalesFollowUp: async () => ({
      message:
        "Здравствуйте! Вы открывали смету. Если остались вопросы, напишите.",
      usage: { inputTokens: 20, outputTokens: 10 },
    }),
    ...overrides,
  };
}

async function rowCount(): Promise<number> {
  const rows = await db.select().from(salesSchema.salesFollowUp);
  return rows.length;
}

async function insertSent(
  estimateId: string,
  createdAt: Date,
  requestId = randomUUID(),
): Promise<void> {
  await db.insert(salesSchema.salesFollowUp).values({
    id: randomUUID(),
    userId: "user-a",
    estimateId,
    kind: "sent",
    channel: "copy",
    message: "Напоминание",
    source: "template",
    requestId,
    createdAt,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  paymentsSchema = await import("../../app/lib/db/payments-schema");
  salesSchema = await import("../../app/lib/db/sales-schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");
  share = await import("../../app/lib/estimates/share-token.server");
  followUps = await import("../../app/lib/sales/follow-up.server");
  followUpAi = await import("../../app/lib/sales/ai.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(salesSchema.salesFollowUp);
  await db.delete(paymentsSchema.estimatePayment);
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

describe("sales follow-up list", () => {
  it("finds a viewed estimate and prepares a personal message", async () => {
    const estimateId = await viewedEstimate({ withLink: true });
    const items = await followUps.listSalesFollowUps("user-a");

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      estimateId,
      status: "viewed",
      amountMinor: 12_000_000,
      reminderNumber: 1,
      maxReminders: 3,
      suggestedChannel: "whatsapp",
    });
    expect(items[0].message).toContain("Здравствуйте, Иван Петров!");
    expect(items[0].message).toContain("120 000 ₽");
    expect(items[0].message).toContain("Квартира на Ленина");
    expect(items[0].message).toContain("/s/");
  });

  it("skips approved, rejected and paid estimates", async () => {
    const approved = await viewedEstimate({ title: "Согласована" });

    await statusServer.moveEstimateStatus("user-a", approved, "approve");

    const rejected = await viewedEstimate({ title: "Отклонена" });

    await statusServer.moveEstimateStatus("user-a", rejected, "reject", {
      reason: "Дорого",
    });

    const paid = await viewedEstimate({ title: "Оплачена" });

    await db.insert(paymentsSchema.estimatePayment).values({
      id: randomUUID(),
      userId: "user-a",
      estimateId: paid,
      amountMinor: 10_000,
      paidAt: new Date(),
      method: "transfer",
      status: "succeeded",
    });

    expect(await followUps.listSalesFollowUps("user-a")).toEqual([]);
  });

  it("waits for the first day, the weekly cooldown and the reminder cap", async () => {
    const fresh = await viewedEstimate({ viewedAgoMs: 60 * 60 * 1000 });

    expect(await followUps.listSalesFollowUps("user-a")).toEqual([]);

    await db
      .update(estimatesSchema.estimate)
      .set({ viewedAt: new Date(Date.now() - 3 * DAY_MS) })
      .where(eq(estimatesSchema.estimate.id, fresh));
    await insertSent(fresh, new Date(Date.now() - 2 * DAY_MS));

    expect(await followUps.listSalesFollowUps("user-a")).toEqual([]);

    const capped = await viewedEstimate({ title: "Три напоминания" });

    for (const days of [30, 20, 10]) {
      await insertSent(capped, new Date(Date.now() - days * DAY_MS));
    }

    expect(await followUps.listSalesFollowUps("user-a")).toEqual([]);
  });

  it("hides a dismissed estimate until the customer opens it again", async () => {
    const estimateId = await viewedEstimate();

    const dismissed = await followUps.recordFollowUpAction({
      userId: "user-a",
      estimateId,
      kind: "dismissed",
      channel: "none",
      message: "",
      source: "template",
      requestId: randomUUID(),
    });

    expect(dismissed).toMatchObject({ ok: true, duplicate: false });
    expect(await followUps.listSalesFollowUps("user-a")).toEqual([]);

    await db.insert(estimatesSchema.shareView).values({
      id: randomUUID(),
      estimateId,
      viewedAt: new Date(),
    });

    expect(await followUps.listSalesFollowUps("user-a")).toHaveLength(1);
  });
});

describe("recording a follow-up action", () => {
  it("records a sent reminder idempotently and starts the cooldown", async () => {
    const estimateId = await viewedEstimate();
    const requestId = randomUUID();
    const first = await followUps.recordFollowUpAction({
      userId: "user-a",
      estimateId,
      kind: "sent",
      channel: "whatsapp",
      message: "Здравствуйте! Это напоминание.",
      source: "template",
      requestId,
    });

    expect(first).toMatchObject({
      ok: true,
      duplicate: false,
      reminderNumber: 1,
    });
    expect(await rowCount()).toBe(1);

    const repeated = await followUps.recordFollowUpAction({
      userId: "user-a",
      estimateId,
      kind: "sent",
      channel: "whatsapp",
      message: "Здравствуйте! Это напоминание.",
      source: "template",
      requestId,
    });

    expect(repeated).toMatchObject({ ok: true, duplicate: true });
    expect(await rowCount()).toBe(1);

    const second = await followUps.recordFollowUpAction({
      userId: "user-a",
      estimateId,
      kind: "sent",
      channel: "whatsapp",
      message: "Здравствуйте! Это напоминание.",
      source: "template",
      requestId: randomUUID(),
    });

    expect(second).toMatchObject({ ok: false, reason: "cooldown" });
    expect(await rowCount()).toBe(1);
  });

  it("refuses the fourth reminder", async () => {
    const estimateId = await viewedEstimate();

    for (const days of [30, 20, 10]) {
      await insertSent(estimateId, new Date(Date.now() - days * DAY_MS));
    }

    const result = await followUps.recordFollowUpAction({
      userId: "user-a",
      estimateId,
      kind: "sent",
      channel: "copy",
      message: "Ещё одно напоминание",
      source: "template",
      requestId: randomUUID(),
    });

    expect(result).toMatchObject({ ok: false, reason: "limit" });
    expect(await rowCount()).toBe(3);
  });

  it("never writes for a foreign, unseen or closed estimate", async () => {
    const estimateId = await viewedEstimate();

    await seedUser("user-b");

    expect(
      await followUps.recordFollowUpAction({
        userId: "user-b",
        estimateId,
        kind: "sent",
        channel: "copy",
        message: "Текст",
        source: "template",
        requestId: randomUUID(),
      }),
    ).toMatchObject({ ok: false, reason: "not_found" });

    const draft = await estimates.createEstimate("user-a");
    const unseen = await followUps.recordFollowUpAction({
      userId: "user-a",
      estimateId: draft,
      kind: "sent",
      channel: "copy",
      message: "Текст",
      source: "template",
      requestId: randomUUID(),
    });

    expect(unseen).toMatchObject({ ok: false, reason: "not_eligible" });

    await statusServer.moveEstimateStatus("user-a", estimateId, "approve");

    expect(
      await followUps.recordFollowUpAction({
        userId: "user-a",
        estimateId,
        kind: "sent",
        channel: "copy",
        message: "Текст",
        source: "template",
        requestId: randomUUID(),
      }),
    ).toMatchObject({ ok: false, reason: "not_eligible" });

    expect(await rowCount()).toBe(0);
  });

  it("rejects an empty message or a malformed request id", async () => {
    const estimateId = await viewedEstimate();

    expect(
      await followUps.recordFollowUpAction({
        userId: "user-a",
        estimateId,
        kind: "sent",
        channel: "copy",
        message: "   ",
        source: "template",
        requestId: randomUUID(),
      }),
    ).toMatchObject({ ok: false, reason: "invalid" });

    expect(
      await followUps.recordFollowUpAction({
        userId: "user-a",
        estimateId,
        kind: "sent",
        channel: "copy",
        message: "Текст",
        source: "template",
        requestId: "short",
      }),
    ).toMatchObject({ ok: false, reason: "invalid" });
  });
});

describe("AI follow-up wording", () => {
  it("records the call and appends the real share link", async () => {
    const estimateId = await viewedEstimate({ withLink: true });
    const result = await followUpAi.runFollowUpAi("user-a", estimateId, {
      provider: fakeProvider({
        draftSalesFollowUp: async (input) => {
          expect(input.clientName).toBe("Иван Петров");
          expect(input.amountLabel).toBe("120 000 ₽");

          return {
            message:
              "Здравствуйте, Иван Петров! Уточните, пожалуйста, вопросы по смете. Ссылка: https://fake.example",
            usage: { inputTokens: 30, outputTokens: 12 },
          };
        },
      }),
    });

    if (!result.ok) throw new Error("expected AI result");

    expect(result.message).toContain("/s/");
    expect(result.message).not.toContain("fake.example");
    expect(result.quota.used).toBe(1);

    const [call] = await db.select().from(aiSchema.aiCall);

    expect(call).toMatchObject({
      kind: "sales_followup",
      status: "ok",
      charged: true,
      inputTokens: 30,
      outputTokens: 12,
    });
    expect(call.costMicros).toBeGreaterThan(0);
  });

  it("falls back to the template when the monthly quota is exhausted", async () => {
    const estimateId = await viewedEstimate();

    for (let index = 0; index < 3; index += 1) {
      await db.insert(aiSchema.aiCall).values({
        id: randomUUID(),
        userId: "user-a",
        kind: "sales_followup",
        provider: "local",
        model: "fake",
        status: "ok",
        charged: true,
        inputTokens: 1,
        outputTokens: 1,
        costMicros: 1,
        durationMs: 1,
      });
    }

    const result = await followUpAi.runFollowUpAi("user-a", estimateId, {
      provider: fakeProvider(),
    });

    expect(result).toMatchObject({ ok: false, reason: "quota" });

    if (result.ok) throw new Error("expected quota refusal");

    expect(result.fallback).toContain("120 000 ₽");
  });

  it("does not charge a failed provider call and keeps the template", async () => {
    const estimateId = await viewedEstimate();
    const result = await followUpAi.runFollowUpAi("user-a", estimateId, {
      provider: fakeProvider({
        draftSalesFollowUp: async () => {
          throw new Error("provider exploded");
        },
      }),
    });

    expect(result).toMatchObject({ ok: false, reason: "provider" });

    if (result.ok) throw new Error("expected provider failure");

    expect(result.fallback).toContain("Если всё подходит");
    const [call] = await db.select().from(aiSchema.aiCall);

    expect(call).toMatchObject({ status: "error", charged: false });
  });

  it("refuses an estimate that is already approved", async () => {
    const estimateId = await viewedEstimate();

    await statusServer.moveEstimateStatus("user-a", estimateId, "approve");

    expect(
      await followUpAi.runFollowUpAi("user-a", estimateId, {
        provider: fakeProvider(),
      }),
    ).toMatchObject({ ok: false, reason: "not_eligible" });
    expect(await db.select().from(aiSchema.aiCall)).toEqual([]);
  });
});
