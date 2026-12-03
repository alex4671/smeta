process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AiProvider } from "../../app/lib/ai/provider";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type AuditSchema = typeof import("../../app/lib/db/audit-schema");
type AiAudit = typeof import("../../app/lib/ai/audit");
type AiAuditServer = typeof import("../../app/lib/ai/audit.server");
type AiAuditFile = typeof import("../../app/lib/ai/audit-file");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let aiSchema: AiSchema;
let auditSchema: AuditSchema;
let audit: AiAudit;
let auditServer: AiAuditServer;
let auditFile: AiAuditFile;

const DAY_MS = 24 * 60 * 60 * 1000;

const PRICE_ITEMS = [
  {
    id: "p-shpaklevka",
    kind: "work" as const,
    name: "Шпаклёвка стен",
    unit: "м²",
    priceMinor: 30_000,
    costMinor: 12_000,
    category: "Отделка",
    favorite: false,
  },
  {
    id: "p-plitka",
    kind: "work" as const,
    name: "Укладка плитки",
    unit: "м²",
    priceMinor: 150_000,
    costMinor: 70_000,
    category: "Плитка",
    favorite: false,
  },
  {
    id: "p-keramogranit",
    kind: "material" as const,
    name: "Керамогранит",
    unit: "м²",
    priceMinor: 90_000,
    costMinor: 50_000,
    category: "Плитка",
    favorite: false,
  },
  {
    id: "p-pokraska",
    kind: "work" as const,
    name: "Покраска стен",
    unit: "м²",
    priceMinor: 25_000,
    costMinor: 9_000,
    category: "Отделка",
    favorite: false,
  },
];

const REGION_GROUPS = [
  {
    categorySlug: "plitka",
    unit: "м²",
    medianMinor: 150_000,
    p25Minor: 120_000,
    p75Minor: 180_000,
  },
];

function input(): import("../../app/lib/ai/audit").AuditInput {
  return {
    title: "Смета подрядчика",
    source: "text",
    fileName: "",
    declaredTotalMinor: 90_000,
    lines: [
      {
        rowNumber: 1,
        name: "Шпаклёвка стен",
        unit: "м²",
        quantityMilli: 60_000,
        unitPriceMinor: 50_000,
        lineTotalMinor: 3_000_000,
        section: "Отделка",
        priceItemId: null,
      },
      {
        rowNumber: 2,
        name: "шпаклевка стен",
        unit: "м2",
        quantityMilli: 10_000,
        unitPriceMinor: 50_000,
        lineTotalMinor: 600_000,
        section: "Отделка",
        priceItemId: null,
      },
      {
        rowNumber: 3,
        name: "Укладка плитки",
        unit: "м²",
        quantityMilli: 12_000,
        unitPriceMinor: 300_000,
        lineTotalMinor: 3_600_000,
        section: "Плитка",
        priceItemId: null,
      },
      {
        rowNumber: 4,
        name: "Керамогранит",
        unit: "м²",
        quantityMilli: 12_000,
        unitPriceMinor: 90_000,
        lineTotalMinor: 1_080_000,
        section: "Плитка",
        priceItemId: null,
      },
      {
        rowNumber: 5,
        name: "Покраска стен",
        unit: "м²",
        quantityMilli: 60_000,
        unitPriceMinor: 25_000,
        lineTotalMinor: 1_500_000,
        section: "Отделка",
        priceItemId: null,
      },
    ],
  };
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedSubscription(userId: string, planId = "pro-monthly") {
  const now = Date.now();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId,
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

function fakeProvider(): AiProvider & {
  auditEstimate: ReturnType<typeof vi.fn>;
} {
  const auditEstimate = vi.fn<AiProvider["auditEstimate"]>(async () => ({
    gaps: [
      {
        name: "Электрика",
        reason: "В смете нет работ по электрике.",
        lineRefs: [1],
      },
    ],
    questions: ["Проверьте сроки.", "Цена выше на 5 000 ₽"],
    usage: { inputTokens: 120, outputTokens: 60 },
  }));

  return {
    id: "local",
    model: "fake-audit-model",
    draftEstimate: async () => ({
      title: "",
      questions: [],
      lines: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    }),
    parsePriceList: async () => ({ supported: false, reason: "later" }),
    auditEstimate,
    parseFloorPlan: async () => ({ supported: false, reason: "later" }),
  };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  auditSchema = await import("../../app/lib/db/audit-schema");
  audit = await import("../../app/lib/ai/audit");
  auditServer = await import("../../app/lib/ai/audit.server");
  auditFile = await import("../../app/lib/ai/audit-file");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(auditSchema.estimateAudit);
  await db.delete(aiSchema.aiCall);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
  await seedUser("user-a");
});

describe("audit facts and assumptions", () => {
  it("finds at least five meaningful issues and keeps facts apart from assumptions", () => {
    const report = audit.buildAuditReport({
      input: input(),
      priceItems: PRICE_ITEMS,
      region: { code: "moskva", name: "Москва" },
      regionGroups: REGION_GROUPS,
    });

    expect(
      report.facts.length + report.assumptions.length,
    ).toBeGreaterThanOrEqual(5);
    expect(report.facts.map((fact) => fact.kind)).toEqual(
      expect.arrayContaining([
        "duplicate",
        "arithmetic_line",
        "arithmetic_total",
      ]),
    );
    expect(
      report.facts.every((fact) =>
        [
          "arithmetic_line",
          "arithmetic_total",
          "duplicate",
          "empty_quantity",
        ].includes(fact.kind),
      ),
    ).toBe(true);

    const overPrice = report.assumptions.filter(
      (assumption) => assumption.kind === "over_price_list",
    );
    const overRegion = report.assumptions.filter(
      (assumption) => assumption.kind === "over_region",
    );

    expect(overPrice.length).toBeGreaterThanOrEqual(2);
    expect(overRegion.length).toBeGreaterThanOrEqual(1);
    expect(overPrice[0]).toMatchObject({
      source: "price_list",
      evidence: {
        referenceMinor: 30_000,
        referenceLabel: "Цена в вашем прайсе",
      },
    });
    expect(overRegion[0]).toMatchObject({
      source: "region_index",
      evidence: {
        referenceMinor: 180_000,
        referenceLabel: "Региональный ориентир (p75)",
      },
    });

    // A duplicate is one fact with both row refs, not two unrelated lines.
    const duplicate = report.facts.find((fact) => fact.kind === "duplicate");
    expect(duplicate?.lineRefs).toEqual([1, 2]);

    expect(report.questions.length).toBeGreaterThanOrEqual(5);
  });

  it("does not flag a price that is inside the catalogue", () => {
    const report = audit.buildAuditReport({
      input: {
        ...input(),
        declaredTotalMinor: 9_680_000,
        lines: input().lines.map((line) => ({
          ...line,
          unitPriceMinor:
            line.name === "Шпаклёвка стен" || line.name === "шпаклевка стен"
              ? 30_000
              : line.unitPriceMinor,
          lineTotalMinor: null,
        })),
      },
      priceItems: PRICE_ITEMS,
    });

    expect(
      report.assumptions.filter(
        (assumption) =>
          assumption.kind === "over_price_list" &&
          assumption.lineRefs.some((ref) => ref === 1 || ref === 2),
      ),
    ).toHaveLength(0);
  });
});

describe("audit parsing", () => {
  it("parses a pasted table and its declared total", () => {
    const parsed = audit.parseAuditText(
      [
        "Работа; Ед.; Кол-во; Цена; Сумма",
        "Шпаклёвка стен; м²; 60; 350; 21000",
        "Покраска стен; м²; 60; 250; 15000",
        "Итого: 36 000",
      ].join("\n"),
      { title: "Санузел" },
    );

    expect(parsed.ok).toBe(true);

    if (!parsed.ok) throw new Error(parsed.error);

    expect(parsed.input.title).toBe("Санузел");
    expect(parsed.input.declaredTotalMinor).toBe(3_600_000);
    expect(parsed.input.lines).toHaveLength(2);
    expect(parsed.input.lines[0]).toMatchObject({
      name: "Шпаклёвка стен",
      unit: "м²",
      quantityMilli: 60_000,
      unitPriceMinor: 35_000,
      lineTotalMinor: 2_100_000,
    });
  });

  it("rejects the whole text when one line is malformed", () => {
    const parsed = audit.parseAuditText(
      "Шпаклёвка стен; м²; 60; 350\nПлохая строка без разделителя",
    );

    expect(parsed.ok).toBe(false);

    if (parsed.ok) throw new Error("should fail");

    expect(parsed.lineErrors).toMatchObject([
      { rowNumber: 2, message: expect.stringContaining("Разделите") },
    ]);
  });

  it("maps spreadsheet columns by header, not by position", () => {
    const parsed = audit.parseAuditTable(
      ["№", "Сумма", "Наименование работ", "Цена", "Ед. изм.", "Количество"],
      [
        ["1", "21000", "Шпаклёвка стен", "350", "м²", "60"],
        ["2", "15000", "Покраска стен", "250", "м²", "60"],
      ],
      { source: "xlsx", fileName: "smeta.xlsx" },
    );

    expect(parsed.ok).toBe(true);

    if (!parsed.ok) throw new Error(parsed.error);

    expect(parsed.input.lines).toHaveLength(2);
    expect(parsed.input.lines[0]).toMatchObject({
      name: "Шпаклёвка стен",
      quantityMilli: 60_000,
      unitPriceMinor: 35_000,
      lineTotalMinor: 2_100_000,
    });
  });

  it("refuses PDF, photo and old .xls instead of imitating recognition", () => {
    expect(
      auditFile.checkAuditFile({
        name: "smeta.pdf",
        bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("PDF") });
    expect(
      auditFile.checkAuditFile({
        name: "smeta.jpg",
        bytes: new Uint8Array([0xff, 0xd8]),
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("Фото") });
    expect(
      auditFile.checkAuditFile({
        name: "smeta.xls",
        bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]),
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining(".xls") });
  });

  it("matches a line only when the unit and the name agree", () => {
    expect(
      audit.matchPriceItem(
        { name: "Шпаклёвка стен и потолков", unit: "м²" },
        PRICE_ITEMS,
      ),
    ).toMatchObject({ id: "p-shpaklevka" });
    expect(
      audit.matchPriceItem(
        { name: "Штукатурка стен", unit: "м²" },
        PRICE_ITEMS,
      ),
    ).toBeNull();
    expect(
      audit.matchPriceItem(
        { name: "Шпаклёвка стен", unit: "шт." },
        PRICE_ITEMS,
      ),
    ).toBeNull();
  });
});

describe("provider output safety", () => {
  it("drops a model question that names a ruble amount", () => {
    expect(
      audit.sanitizeProviderText("Цена выше на 5 000 ₽, уточните состав."),
    ).toBeNull();
    expect(audit.sanitizeProviderText("Уточните сроки и этапы.")).toBe(
      "Уточните сроки и этапы.",
    );
  });

  it("merges gaps and questions but never turns them into facts", () => {
    const report = audit.buildAuditReport({
      input: input(),
      priceItems: PRICE_ITEMS,
    });
    const merged = audit.mergeProviderAudit(
      report,
      {
        gaps: [
          {
            name: "Электрика",
            reason: "Нет работ по электрике.",
            lineRefs: [1, 999],
          },
        ],
        questions: ["Проверьте сроки.", "Завышение на 5 000 ₽"],
      },
      new Set([1, 2, 3, 4, 5]),
    );

    expect(merged.facts).toEqual(report.facts);
    expect(merged.assumptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "ai_gap",
          source: "ai",
          lineRefs: [1],
        }),
      ]),
    );
    expect(merged.questions.map((question) => question.text)).toContain(
      "Проверьте сроки.",
    );
    expect(
      merged.questions.some((question) => question.text.includes("₽")),
    ).toBe(false);
  });
});

describe("audit storage, quota and provider call", () => {
  it("stores a hashed token and the deterministic report, not the source bytes", async () => {
    const created = await auditServer.createEstimateAudit({
      userId: "user-a",
      input: input(),
    });
    const record = await auditServer.getEstimateAuditByToken(created.token);

    expect(record).not.toBeNull();
    expect(record?.tokenHash).not.toBe(created.token);
    expect(record?.title).toBe("Смета подрядчика");
    expect(JSON.parse(record!.reportJson)).toMatchObject({
      lineCount: 5,
    });
    expect(record!.inputJson).not.toContain("sourceBytes");
    expect(
      await auditServer.getEstimateAuditByToken("not-a-real-token"),
    ).toBeNull();
  });

  it("deletes an uploaded document after the retention window", async () => {
    expect(
      await auditServer.createEstimateAudit({
        userId: "user-a",
        input: input(),
      }),
    ).toBeTruthy();

    expect(
      await auditServer.pruneEstimateAudits(new Date(Date.now() + 31 * DAY_MS)),
    ).toBe(1);
    expect(await db.select().from(auditSchema.estimateAudit)).toHaveLength(0);
  });

  it("refuses the full report on the free tier without calling the provider", async () => {
    const created = await auditServer.createEstimateAudit({
      userId: "user-a",
      input: input(),
    });
    const provider = fakeProvider();

    const result = await auditServer.runAiAudit("user-a", created.token, {
      provider,
    });

    expect(result).toMatchObject({ ok: false, reason: "paywall" });
    expect(provider.auditEstimate).not.toHaveBeenCalled();
  });

  it("charges one audit, logs model and tokens, and returns the cached report next time", async () => {
    await seedSubscription("user-a");
    const created = await auditServer.createEstimateAudit({
      userId: "user-a",
      input: input(),
    });
    const provider = fakeProvider();

    const first = await auditServer.runAiAudit("user-a", created.token, {
      provider,
    });

    expect(first.ok).toBe(true);

    if (!first.ok) throw new Error(first.message);

    expect(first.report.assumptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "ai_gap", source: "ai" }),
      ]),
    );
    expect(first.quota).toMatchObject({ limit: 50, used: 1, remaining: 49 });

    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      userId: "user-a",
      kind: "audit",
      provider: "local",
      model: "fake-audit-model",
      status: "ok",
      charged: true,
      inputTokens: 120,
      outputTokens: 60,
    });
    expect(calls[0].costMicros).toBeGreaterThan(0);

    const second = await auditServer.runAiAudit("user-a", created.token, {
      provider,
    });

    expect(second).toMatchObject({ ok: true, cached: true });
    expect(provider.auditEstimate).toHaveBeenCalledTimes(1);
    expect(await auditServer.getAiAuditQuota("user-a")).toMatchObject({
      used: 1,
    });
  });

  it("keeps the summary and does not charge when the provider fails", async () => {
    await seedSubscription("user-a");
    const created = await auditServer.createEstimateAudit({
      userId: "user-a",
      input: input(),
    });
    const provider: AiProvider = {
      id: "local",
      model: "broken",
      draftEstimate: async () => ({
        title: "",
        questions: [],
        lines: [],
        usage: { inputTokens: 0, outputTokens: 0 },
      }),
      parsePriceList: async () => ({ supported: false, reason: "later" }),
      auditEstimate: async () => {
        throw new Error("provider exploded");
      },
      parseFloorPlan: async () => ({ supported: false, reason: "later" }),
    };

    const result = await auditServer.runAiAudit("user-a", created.token, {
      provider,
    });

    expect(result).toMatchObject({ ok: false, reason: "provider" });
    expect(await auditServer.getAiAuditQuota("user-a")).toMatchObject({
      used: 0,
      remaining: 50,
    });

    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      kind: "audit",
      status: "error",
      charged: false,
      costMicros: 0,
    });
  });

  it("refuses a run after the monthly limit is spent", async () => {
    await seedSubscription("user-a");
    const created = await auditServer.createEstimateAudit({
      userId: "user-a",
      input: input(),
    });
    const now = new Date();

    for (let index = 0; index < 50; index += 1) {
      await db.insert(aiSchema.aiCall).values({
        id: randomUUID(),
        userId: "user-a",
        kind: "audit",
        provider: "local",
        model: "fake",
        status: "ok",
        charged: true,
        inputTokens: 1,
        outputTokens: 1,
        costMicros: 1,
        durationMs: 1,
        createdAt: now,
      });
    }

    const provider = fakeProvider();
    const result = await auditServer.runAiAudit("user-a", created.token, {
      provider,
    });

    expect(result).toMatchObject({ ok: false, reason: "quota" });
    expect(provider.auditEstimate).not.toHaveBeenCalled();
  });

  it("claims an anonymous audit for the first signed-in owner and hides it from others", async () => {
    await seedUser("user-b");
    const created = await auditServer.createEstimateAudit({
      userId: null,
      input: input(),
    });

    expect(await auditServer.claimEstimateAudit(created.token, "user-a")).toBe(
      true,
    );
    expect(await auditServer.claimEstimateAudit(created.token, "user-b")).toBe(
      false,
    );

    await seedSubscription("user-b");
    const provider = fakeProvider();
    const result = await auditServer.runAiAudit("user-b", created.token, {
      provider,
    });

    expect(result).toMatchObject({ ok: false, reason: "not_found" });
    expect(provider.auditEstimate).not.toHaveBeenCalled();
  });
});
