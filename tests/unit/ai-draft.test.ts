process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AiProvider } from "../../app/lib/ai/provider";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type AiServer = typeof import("../../app/lib/ai/ai.server");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let aiSchema: AiSchema;
let ai: AiServer;
let estimates: Estimates;
let priceItems: PriceItems;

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

function fakeProvider(
  lines: Awaited<ReturnType<AiProvider["draftEstimate"]>>["lines"] = [
    {
      priceItemId: null,
      kind: "work",
      name: "Установка двери",
      unit: "шт.",
      quantityMilli: 2_000,
      section: "Новые позиции",
    },
  ],
): AiProvider & { draftEstimate: ReturnType<typeof vi.fn> } {
  const draftEstimate = vi.fn<AiProvider["draftEstimate"]>(async () => ({
    title: "Ремонт квартиры",
    questions: ["Какая площадь?"] as string[],
    lines,
    usage: { inputTokens: 1_000, outputTokens: 500 },
  }));

  return {
    id: "local",
    model: "fake-model",
    draftEstimate,
    parsePriceList: async () => ({
      supported: false as const,
      reason: "later ticket",
    }),
    auditEstimate: async () => ({
      supported: false as const,
      reason: "later ticket",
    }),
    parseFloorPlan: async () => ({
      supported: false as const,
      reason: "later ticket",
    }),
  };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceListSchema = await import("../../app/lib/db/price-list-schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  ai = await import("../../app/lib/ai/ai.server");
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

describe("AI draft quota and logging", () => {
  it("redacts contacts before the description leaves the server", async () => {
    const draftEstimate = vi.fn<AiProvider["draftEstimate"]>(async () => ({
      title: "Ремонт",
      questions: ["Какая площадь?"],
      lines: [],
      usage: { inputTokens: 1, outputTokens: 1 },
    }));
    const provider: AiProvider = {
      id: "local",
      model: "fake-model",
      draftEstimate,
      parsePriceList: async () => ({ supported: false, reason: "later" }),
      auditEstimate: async () => ({ supported: false, reason: "later" }),
      parseFloorPlan: async () => ({ supported: false, reason: "later" }),
    };

    await ai.runAiDraft(
      "user-a",
      {
        description: "Ремонт кухни, телефон +7 (999) 123-45-67, почта a@b.ru",
        answers: "",
      },
      { provider },
    );

    const input = draftEstimate.mock.calls[0][0];

    expect(input.description).toContain("[телефон]");
    expect(input.description).toContain("[email]");
    expect(input.description).not.toContain("999");
    expect(input.description).not.toContain("a@b.ru");
  });

  it("does not charge a clarification pass but logs its model and tokens", async () => {
    const provider = fakeProvider();

    const first = await ai.runAiDraft(
      "user-a",
      { description: "Ремонт квартиры 60 м²", answers: "" },
      { provider },
    );

    expect(first.ok).toBe(true);
    expect(await ai.getAiQuota("user-a")).toMatchObject({
      limit: 3,
      used: 0,
      remaining: 3,
    });

    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      userId: "user-a",
      provider: "local",
      model: "fake-model",
      status: "ok",
      charged: false,
      inputTokens: 1_000,
      outputTokens: 500,
    });
    expect(calls[0].costMicros).toBeGreaterThan(0);
  });

  it("charges a completed draft and refuses the fourth free draft", async () => {
    const provider = fakeProvider();
    await createPriceItem();

    for (let index = 0; index < 3; index += 1) {
      const result = await ai.runAiDraft(
        "user-a",
        { description: "Ремонт квартиры 60 м²", answers: "Площадь 60 м²" },
        { provider },
      );

      expect(result.ok).toBe(true);
    }

    expect(await ai.getAiQuota("user-a")).toMatchObject({
      limit: 3,
      used: 3,
      remaining: 0,
    });

    const refused = await ai.runAiDraft(
      "user-a",
      { description: "Ещё один объект", answers: "Площадь 20 м²" },
      { provider },
    );

    expect(refused).toMatchObject({ ok: false, reason: "quota" });
    expect(provider.draftEstimate).toHaveBeenCalledTimes(3);
  });

  it("keeps the input and does not charge when the provider fails", async () => {
    const provider: AiProvider = {
      id: "local",
      model: "fake-model",
      draftEstimate: async () => {
        throw new Error("provider exploded");
      },
      parsePriceList: async () => ({ supported: false, reason: "later" }),
      auditEstimate: async () => ({ supported: false, reason: "later" }),
      parseFloorPlan: async () => ({ supported: false, reason: "later" }),
    };

    const result = await ai.runAiDraft(
      "user-a",
      { description: "Ремонт кухни 12 м²", answers: "" },
      { provider },
    );

    expect(result).toMatchObject({
      ok: false,
      reason: "provider",
      description: "Ремонт кухни 12 м²",
    });

    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      status: "error",
      charged: false,
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
    });
    expect(await ai.getAiQuota("user-a")).toMatchObject({ used: 0 });
  });
});

describe("saving an AI draft", () => {
  it("creates a draft estimate, uses catalogue prices and adds unknown items", async () => {
    const itemId = await createPriceItem();

    const saved = await ai.saveAiDraft("user-a", {
      title: "Ремонт квартиры",
      lines: [
        {
          priceItemId: itemId,
          kind: "work",
          name: "Подменённое название",
          unit: "м",
          quantityMilli: 20_000,
          unitPriceMinor: 1,
          section: "Отделка",
        },
        {
          priceItemId: null,
          kind: "work",
          name: "Установка двери",
          unit: "шт.",
          quantityMilli: 2_000,
          unitPriceMinor: 12_345,
          section: "Монтаж",
        },
      ],
    });

    expect(saved.ok).toBe(true);

    if (!saved.ok) throw new Error("not saved");

    const detail = await estimates.getEstimateForUser(
      "user-a",
      saved.estimateId,
    );

    expect(detail).toMatchObject({
      title: "Ремонт квартиры",
      status: "draft",
      sentAt: null,
      approvedAt: null,
    });
    expect(detail?.sections.map((section) => section.title)).toEqual([
      "Отделка",
      "Монтаж",
    ]);
    expect(detail?.sections.flatMap((section) => section.items)).toMatchObject([
      {
        name: "Шпаклёвка стен",
        unit: "м²",
        quantityMilli: 20_000,
        unitPriceMinor: 30_000,
      },
      {
        name: "Установка двери",
        unit: "шт.",
        quantityMilli: 2_000,
        unitPriceMinor: 12_345,
      },
    ]);

    const catalogue = await priceItems.listPriceItems("user-a");

    expect(catalogue).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Шпаклёвка стен",
          priceMinor: 30_000,
        }),
        expect.objectContaining({
          name: "Установка двери",
          priceMinor: 12_345,
        }),
      ]),
    );
  });

  it("does not create an empty estimate when every catalogue line vanished", async () => {
    const saved = await ai.saveAiDraft("user-a", {
      title: "Устаревший черновик",
      lines: [
        {
          priceItemId: "deleted-price-item",
          kind: "work",
          name: "Шпаклёвка стен",
          unit: "м²",
          quantityMilli: 20_000,
          unitPriceMinor: 1,
          section: "Отделка",
        },
      ],
    });

    expect(saved).toEqual({ ok: false, reason: "empty" });
    expect(
      await estimates.listEstimatePage(
        "user-a",
        (await import("../../app/lib/estimates/list-query"))
          .DEFAULT_ESTIMATE_LIST_QUERY,
      ),
    ).toMatchObject({ total: 0 });
  });

  it("refuses an empty preview without creating an estimate", async () => {
    const saved = await ai.saveAiDraft("user-a", {
      title: "Пустая",
      lines: [],
    });

    expect(saved).toEqual({ ok: false, reason: "empty" });
    expect(
      await estimates.listEstimatePage(
        "user-a",
        (await import("../../app/lib/estimates/list-query"))
          .DEFAULT_ESTIMATE_LIST_QUERY,
      ),
    ).toMatchObject({ total: 0 });
  });
});
