process.env.DATABASE_URL = ":memory:";

import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AiProvider } from "../../app/lib/ai/provider";
import type { EstimateImportDraft } from "../../app/lib/ai/estimate-import";
import type { EstimateImportRowView } from "../../app/lib/ai/estimate-import.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type ImportSchema = typeof import("../../app/lib/db/estimate-import-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type ImportServer = typeof import("../../app/lib/ai/estimate-import.server");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");

let db: Db;
let authSchema: AuthSchema;
let aiSchema: AiSchema;
let importSchema: ImportSchema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let server: ImportServer;
let estimates: Estimates;
let priceItems: PriceItems;

const CSV = [
  "Наименование;Ед.;Кол-во;Цена",
  "Укладка плитки;м2;12;1 200,50",
  "Керамогранит;м2;14;850",
  "Итого;;;;18 000",
].join("\n");

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n");

function fakeProvider(
  columns = {
    name: 0,
    unit: 1,
    quantity: 2,
    price: 3,
    section: null,
    kind: null,
  },
  usage = { inputTokens: 1_200, outputTokens: 400 },
): AiProvider & { parseEstimateFile: ReturnType<typeof vi.fn> } {
  const parseEstimateFile = vi.fn<NonNullable<AiProvider["parseEstimateFile"]>>(
    async () => ({ columns, usage }),
  );

  return {
    id: "local",
    model: "fake-import-model",
    draftEstimate: async () => ({
      title: "",
      questions: [],
      lines: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    }),
    parsePriceList: async () => ({ supported: false, reason: "later" }),
    auditEstimate: async () => ({ supported: false, reason: "later" }),
    parseFloorPlan: async () => ({ supported: false, reason: "later" }),
    parseEstimateFile,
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

async function createJob(
  provider: AiProvider,
  bytes = new TextEncoder().encode(CSV),
  fileName = "old-estimate.csv",
) {
  const created = await server.createEstimateImportJob(
    "user-a",
    { fileName, mimeType: "text/csv", bytes },
    { provider },
  );

  if (!created.ok) throw new Error(created.error);

  const view = await server.getEstimateImportJob("user-a", created.jobId);

  if (!view) throw new Error("job missing");

  return { created, view };
}

function draftsFrom(
  rows: readonly EstimateImportRowView[],
): EstimateImportDraft[] {
  return rows.map((row) => ({
    rowNumber: row.rowNumber,
    kind: row.kind,
    name: row.name,
    unit: row.unit,
    quantity: row.quantity,
    price: row.price,
    section: row.section,
    accepted: row.accepted,
  }));
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  importSchema = await import("../../app/lib/db/estimate-import-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceListSchema = await import("../../app/lib/db/price-list-schema");
  server = await import("../../app/lib/ai/estimate-import.server");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(importSchema.estimateImportRow);
  await db.delete(importSchema.estimateImportJob);
  await db.delete(aiSchema.aiCall);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(priceListSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("estimate import job", () => {
  it("turns a csv into a reviewed preview and records one ai_call", async () => {
    const provider = fakeProvider();
    const { created, view } = await createJob(provider);

    expect(created).toMatchObject({
      ok: true,
      counts: { totalRows: 2, okRows: 2, duplicateRows: 0, errorRows: 0 },
    });
    expect(view.rows).toMatchObject([
      {
        rowNumber: 2,
        kind: "work",
        name: "Укладка плитки",
        unit: "м²",
        quantityMilli: 12_000,
        priceMinor: 120_050,
        status: "ok",
        accepted: true,
      },
      {
        rowNumber: 3,
        kind: "material",
        name: "Керамогранит",
        unit: "м²",
        quantityMilli: 14_000,
        priceMinor: 85_000,
        status: "ok",
      },
    ]);

    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      kind: "estimate_import",
      provider: "local",
      model: "fake-import-model",
      status: "ok",
      charged: true,
      inputTokens: 1_200,
      outputTokens: 400,
    });
    expect(calls[0].costMicros).toBeGreaterThan(0);
    expect(await server.getEstimateImportQuota("user-a")).toMatchObject({
      limit: 3,
      used: 1,
      remaining: 2,
    });
  });

  it("gives the provider only the header row, not the document", async () => {
    const provider = fakeProvider();
    await createJob(provider);

    expect(provider.parseEstimateFile).toHaveBeenCalledTimes(1);
    expect(provider.parseEstimateFile.mock.calls[0][0]).toEqual({
      format: "csv",
      headers: ["Наименование", "Ед.", "Кол-во", "Цена"],
    });
    expect(provider.parseEstimateFile.mock.calls[0][0]).not.toHaveProperty(
      "rows",
    );
    expect(provider.parseEstimateFile.mock.calls[0][0]).not.toHaveProperty(
      "fileName",
    );
  });

  it("refuses a pdf without calling the provider or spending the limit", async () => {
    const provider = fakeProvider();
    const result = await server.createEstimateImportJob(
      "user-a",
      { fileName: "old.pdf", mimeType: "application/pdf", bytes: PDF_BYTES },
      { provider },
    );

    expect(result).toMatchObject({ ok: false, reason: "file" });
    expect(result.ok ? "" : result.error).toContain("PDF");
    expect(provider.parseEstimateFile).not.toHaveBeenCalled();
    expect(await db.select().from(aiSchema.aiCall)).toEqual([]);
    expect(await server.getEstimateImportQuota("user-a")).toMatchObject({
      used: 0,
      remaining: 3,
    });
  });

  it("keeps the deterministic labels when the provider fails, without charging", async () => {
    const provider: AiProvider = {
      ...fakeProvider(),
      parseEstimateFile: async () => {
        throw new Error("provider exploded");
      },
    };
    const { view } = await createJob(provider);

    expect(view.rows).toHaveLength(2);
    expect(view.job.provider).toBeNull();
    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      kind: "estimate_import",
      status: "error",
      charged: false,
      costMicros: 0,
    });
    expect(await server.getEstimateImportQuota("user-a")).toMatchObject({
      used: 0,
    });
  });

  it("reads a real xlsx with a title above the header", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Смета");

    sheet.addRow(["Смета на ремонт"]);
    sheet.addRow(["Наименование", "Ед.", "Кол-во", "Цена"]);
    sheet.addRow(["Демонтаж плитки", "м2", 10, 250]);
    sheet.addRow(["Укладка плитки", "м2", 10, 1200.5]);
    const bytes = new Uint8Array(
      (await workbook.xlsx.writeBuffer()) as ArrayBuffer,
    );

    const { view } = await createJob(
      fakeProvider(),
      bytes,
      "old-estimate.xlsx",
    );

    expect(view.job.headerRow).toBe(1);
    expect(view.rows).toMatchObject([
      { rowNumber: 3, name: "Демонтаж плитки", quantityMilli: 10_000 },
      { rowNumber: 4, name: "Укладка плитки", priceMinor: 120_050 },
    ]);
  });

  it("does not charge when every row is an error", async () => {
    const provider = fakeProvider();
    const bytes = new TextEncoder().encode(
      "Наименование;Ед.;Кол-во;Цена\n;;;\nБитая строка;;;;\n",
    );
    const result = await server.createEstimateImportJob(
      "user-a",
      { fileName: "bad.csv", mimeType: "text/csv", bytes },
      { provider },
    );

    expect(result.ok).toBe(true);

    if (!result.ok) throw new Error(result.error);

    const view = await server.getEstimateImportJob("user-a", result.jobId);

    expect(view?.rows).toMatchObject([{ status: "error", accepted: false }]);
    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0].charged).toBe(false);
    expect(await server.getEstimateImportQuota("user-a")).toMatchObject({
      used: 0,
    });
  });
});

describe("confirming an import", () => {
  it("writes checked rows to a new draft estimate with file prices", async () => {
    const { view } = await createJob(fakeProvider());
    const result = await server.confirmEstimateImport("user-a", view.job.id, {
      rows: draftsFrom(view.rows),
      targetEstimate: true,
      targetPriceList: false,
      existingEstimateId: null,
      title: "Старая смета",
      duplicatePolicy: null,
    });

    expect(result).toMatchObject({
      ok: true,
      lineCount: 2,
      writtenPriceItems: 0,
    });

    if (!result.ok || !result.estimateId) throw new Error("not created");

    const detail = await estimates.getEstimateForUser(
      "user-a",
      result.estimateId,
    );

    expect(detail).toMatchObject({ title: "Старая смета", status: "draft" });
    expect(detail?.sections).toHaveLength(1);
    expect(detail?.sections[0].items).toMatchObject([
      {
        name: "Укладка плитки",
        unit: "м²",
        quantityMilli: 12_000,
        unitPriceMinor: 120_050,
        kind: "work",
      },
      {
        name: "Керамогранит",
        quantityMilli: 14_000,
        unitPriceMinor: 85_000,
        kind: "material",
      },
    ]);
    expect(await server.getEstimateImportJob("user-a", view.job.id)).toBeNull();
  });

  it("requires a duplicate decision before writing to the price list", async () => {
    await priceItems.createPriceItem("user-a", {
      kind: "work",
      name: "Укладка плитки",
      unit: "м²",
      priceMinor: 100_000,
      costMinor: 40_000,
      category: "Отделка",
      sku: null,
      supplier: null,
    });

    const { view } = await createJob(fakeProvider());
    const base = {
      rows: draftsFrom(view.rows),
      targetEstimate: false,
      targetPriceList: true,
      existingEstimateId: null,
      title: "Импорт",
    };

    expect(
      await server.confirmEstimateImport("user-a", view.job.id, {
        ...base,
        duplicatePolicy: null,
      }),
    ).toMatchObject({ ok: false, reason: "policy_required" });

    const skipped = await server.confirmEstimateImport("user-a", view.job.id, {
      ...base,
      rows: draftsFrom(
        (await server.getEstimateImportJob("user-a", view.job.id))!.rows,
      ),
      duplicatePolicy: "skip",
    });

    expect(skipped).toMatchObject({
      ok: true,
      writtenPriceItems: 1,
      skippedPriceItems: 1,
    });

    const items = await db.select().from(priceListSchema.priceItem);

    expect(items).toHaveLength(2);
    expect(
      items.find((item) => item.name === "Укладка плитки")?.priceMinor,
    ).toBe(100_000);
  });

  it("updates a duplicate price only after the explicit update choice", async () => {
    await priceItems.createPriceItem("user-a", {
      kind: "work",
      name: "Укладка плитки",
      unit: "м²",
      priceMinor: 100_000,
      costMinor: 40_000,
      category: "Отделка",
      sku: null,
      supplier: null,
    });

    const { view } = await createJob(fakeProvider());
    const result = await server.confirmEstimateImport("user-a", view.job.id, {
      rows: draftsFrom(view.rows),
      targetEstimate: false,
      targetPriceList: true,
      existingEstimateId: null,
      title: "Импорт",
      duplicatePolicy: "update",
    });

    expect(result).toMatchObject({
      ok: true,
      updatedPriceItems: 1,
      writtenPriceItems: 1,
    });

    const items = await db.select().from(priceListSchema.priceItem);
    const updated = items.find((item) => item.name === "Укладка плитки");

    expect(updated?.priceMinor).toBe(120_050);
    expect(updated?.costMinor).toBe(40_000);
  });

  it("appends to an existing draft and refuses a sent estimate", async () => {
    const estimateId = await estimates.createEstimate("user-a", "Черновик");
    const sectionId = await estimates.addSection(
      "user-a",
      estimateId,
      "Импорт старой сметы",
    );

    if (!sectionId) throw new Error("section missing");

    await estimates.addItem("user-a", estimateId, sectionId, {
      name: "Старая строка",
      unit: "шт.",
      quantityMilli: 1_000,
      unitPriceMinor: 1_000,
    });
    const { view } = await createJob(fakeProvider());
    const result = await server.confirmEstimateImport("user-a", view.job.id, {
      rows: draftsFrom(view.rows),
      targetEstimate: true,
      targetPriceList: false,
      existingEstimateId: estimateId,
      title: "Игнорируется",
      duplicatePolicy: null,
    });

    expect(result).toMatchObject({ ok: true, estimateId, lineCount: 2 });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.sections).toHaveLength(1);
    expect(detail?.sections[0].items.map((item) => item.name)).toEqual([
      "Старая строка",
      "Укладка плитки",
      "Керамогранит",
    ]);

    const sent = await estimates.createEstimate("user-a", "Отправлена");

    await db
      .update(estimatesSchema.estimate)
      .set({ status: "sent" })
      .where(eq(estimatesSchema.estimate.id, sent));

    const second = await createJob(fakeProvider());
    const refused = await server.confirmEstimateImport(
      "user-a",
      second.view.job.id,
      {
        rows: draftsFrom(second.view.rows),
        targetEstimate: true,
        targetPriceList: false,
        existingEstimateId: sent,
        title: "Импорт",
        duplicatePolicy: null,
      },
    );

    expect(refused).toMatchObject({ ok: false, reason: "not_draft" });
  });

  it("blocks an accepted row with an error and keeps the edits", async () => {
    const { view } = await createJob(fakeProvider());
    const rows = draftsFrom(view.rows);

    rows[0] = { ...rows[0]!, quantity: "12,3456", accepted: true };

    const result = await server.confirmEstimateImport("user-a", view.job.id, {
      rows,
      targetEstimate: true,
      targetPriceList: false,
      existingEstimateId: null,
      title: "Импорт",
      duplicatePolicy: null,
    });

    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    expect(result.ok ? [] : result.rows?.[0]).toMatchObject({
      status: "error",
      quantity: "12,3456",
    });
    expect(await db.select().from(estimatesSchema.estimate)).toEqual([]);
  });

  it("applies the free estimate limit inside the import", async () => {
    for (let index = 0; index < 3; index += 1) {
      await db.insert(estimatesSchema.estimate).values({
        id: "existing-" + index,
        userId: "user-a",
        title: "Существующая",
      });
    }

    const { view } = await createJob(fakeProvider());
    const result = await server.confirmEstimateImport("user-a", view.job.id, {
      rows: draftsFrom(view.rows),
      targetEstimate: true,
      targetPriceList: false,
      existingEstimateId: null,
      title: "Импорт",
      duplicatePolicy: null,
    });

    expect(result).toMatchObject({ ok: false, reason: "limit" });
    expect(await db.select().from(estimatesSchema.estimate)).toHaveLength(3);
  });

  it("cancels without writing and prunes expired previews", async () => {
    const { view } = await createJob(fakeProvider());

    expect(await server.cancelEstimateImport("user-b", view.job.id)).toBe(
      false,
    );
    expect(await server.cancelEstimateImport("user-a", view.job.id)).toBe(true);
    expect(await server.getEstimateImportJob("user-a", view.job.id)).toBeNull();
    expect(await db.select().from(priceListSchema.priceItem)).toEqual([]);

    const second = await createJob(fakeProvider());
    const removed = await server.pruneEstimateImports(
      new Date(Date.now() + 31 * 24 * 60 * 60 * 1_000),
      30,
    );

    expect(removed).toBe(1);
    expect(await db.select().from(importSchema.estimateImportRow)).toEqual([]);
    expect(
      await server.getEstimateImportJob("user-a", second.view.job.id),
    ).toBeNull();
  });
});
