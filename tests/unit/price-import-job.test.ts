process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type PriceSchema = typeof import("../../app/lib/db/price-list-schema");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type ImportServer = typeof import("../../app/lib/price-list/import.server");

let db: Db;
let authSchema: AuthSchema;
let priceSchema: PriceSchema;
let priceItems: PriceItems;
let imports: ImportServer;

function csv(rows: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    rows
      .map((row) =>
        row
          .map((cell) =>
            /[",;\n]/.test(cell)
              ? '"' + cell.replaceAll('"', '""') + '"'
              : cell,
          )
          .join(";"),
      )
      .join("\n"),
  );
}

const HEADER = [
  "Наименование",
  "Ед.",
  "Цена",
  "Себестоимость",
  "Категория",
  "Артикул",
  "Вид",
];

function file(rows: readonly (readonly string[])[], name = "price.csv") {
  return {
    fileName: name,
    mimeType: "text/csv",
    bytes: csv([HEADER, ...rows]),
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

async function createExisting(
  overrides: Partial<
    import("../../app/lib/price-list/inputs").PriceItemInput
  > = {},
): Promise<string> {
  const result = await priceItems.createPriceItem("user-a", {
    kind: "work",
    name: "Укладка плитки",
    unit: "м²",
    priceMinor: 120_000,
    costMinor: 70_000,
    category: "Плитка",
    sku: null,
    supplier: null,
    ...overrides,
  });

  if (!result.ok) throw new Error("not created");

  return result.id;
}

async function createJob(rows: readonly (readonly string[])[]) {
  const created = await imports.createPriceImportJob(
    "user-a",
    file(rows),
    "work",
  );

  if (!created.ok) throw new Error(created.error);

  return created;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  priceSchema = await import("../../app/lib/db/price-list-schema");
  priceItems = await import("../../app/lib/price-list/price-items.server");
  imports = await import("../../app/lib/price-list/import.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(priceSchema.priceImportRow);
  await db.delete(priceSchema.priceImportJob);
  await db.delete(priceSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser("user-a");
});

describe("import job preview", () => {
  it("parses a small file into a ready job with counts", async () => {
    const created = await createJob([
      ["Укладка плитки", "м²", "1200", "700", "Плитка", "A-1", ""],
      ["Поклейка обоев", "м²", "300", "", "", "", "работа"],
      ["Плохая строка", "м²", "дорого", "", "", "", ""],
    ]);

    expect(created.state).toBe("ready");

    const view = await imports.getPriceImportJob("user-a", created.jobId);

    expect(view?.job).toMatchObject({
      state: "ready",
      totalRows: 3,
      okRows: 2,
      duplicateRows: 0,
      errorRows: 1,
    });
    expect(view?.preview.map((row) => row.rowNumber)).toEqual([2, 3, 4]);
    expect(view?.preview[2]).toMatchObject({
      status: "error",
      error: "Цена — число в рублях до двух знаков после запятой.",
    });
    expect(view?.mapping).toMatchObject({
      name: 0,
      unit: 1,
      price: 2,
      cost: 3,
    });
  });

  it("shows a catalogue duplicate without writing anything", async () => {
    await createExisting();
    const created = await createJob([
      ["  укладка ПЛИТКИ ", "м²", "1300", "700", "Плитка", "", ""],
    ]);

    const view = await imports.getPriceImportJob("user-a", created.jobId);

    expect(view?.job).toMatchObject({ duplicateRows: 1, okRows: 0 });
    expect(view?.duplicates[0]).toMatchObject({
      status: "duplicate",
      duplicateOfRow: null,
    });
    expect(view?.duplicates[0]?.existingItemId).toBeTruthy();
    expect(await priceItems.listPriceItems("user-a")).toHaveLength(1);
  });

  it("keeps a job that needs a mapping pending", async () => {
    const created = await imports.createPriceImportJob(
      "user-a",
      {
        fileName: "price.csv",
        mimeType: "text/csv",
        bytes: csv([
          ["A", "B", "C"],
          ["Поклейка обоев", "м²", "300"],
        ]),
      },
      "work",
    );

    expect(created).toMatchObject({ ok: true, state: "pending" });

    if (!created.ok) return;

    const saved = await imports.savePriceImportMapping(
      "user-a",
      created.jobId,
      {
        name: 0,
        unit: 1,
        price: 2,
        cost: null,
        category: null,
        sku: null,
        supplier: null,
        kind: null,
      },
    );

    expect(saved).toEqual({ ok: true, state: "ready" });

    const view = await imports.getPriceImportJob("user-a", created.jobId);

    expect(view?.job).toMatchObject({ okRows: 1, errorRows: 0 });
  });
});

describe("confirming an import", () => {
  it("requires an explicit choice when the file has duplicates", async () => {
    await createExisting();
    const created = await createJob([
      ["Укладка плитки", "м²", "1300", "", "", "", ""],
      ["Поклейка обоев", "м²", "300", "", "", "", ""],
    ]);

    expect(
      await imports.confirmPriceImportJob("user-a", created.jobId, null),
    ).toEqual({ ok: false, reason: "policy_required" });
    expect(await priceItems.listPriceItems("user-a")).toHaveLength(1);

    const view = await imports.getPriceImportJob("user-a", created.jobId);

    expect(view?.job.state).toBe("ready");
  });

  it("skips duplicates and writes the new rows", async () => {
    const existingId = await createExisting();
    const created = await createJob([
      ["Укладка плитки", "м²", "1300", "", "", "", ""],
      ["Поклейка обоев", "м²", "300", "", "Отделка", "", ""],
    ]);

    expect(
      await imports.confirmPriceImportJob("user-a", created.jobId, "skip"),
    ).toEqual({ ok: true, mode: "inline" });

    const items = await priceItems.listPriceItems("user-a");

    expect(items).toHaveLength(2);
    expect(items.find((item) => item.id === existingId)?.priceMinor).toBe(
      120_000,
    );

    const view = await imports.getPriceImportJob("user-a", created.jobId);

    expect(view?.job).toMatchObject({
      state: "completed",
      writtenRows: 1,
      updatedRows: 0,
      skippedRows: 1,
    });
  });

  it("updates an existing position instead of creating a second one", async () => {
    const existingId = await createExisting();
    const created = await imports.createPriceImportJob(
      "user-a",
      {
        fileName: "price.csv",
        mimeType: "text/csv",
        bytes: csv([
          [...HEADER, "Поставщик"],
          ["укладка плитки", "м²", "1300", "800", "Плитка", "NEW", "", "Склад"],
        ]),
      },
      "work",
    );

    if (!created.ok) throw new Error(created.error);

    expect(
      await imports.confirmPriceImportJob("user-a", created.jobId, "update"),
    ).toEqual({ ok: true, mode: "inline" });

    const items = await priceItems.listPriceItems("user-a");

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: existingId,
      name: "Укладка плитки",
      priceMinor: 130_000,
      costMinor: 80_000,
      sku: "NEW",
      supplier: "Склад",
    });
    expect(
      (await imports.getPriceImportJob("user-a", created.jobId))?.job,
    ).toMatchObject({ updatedRows: 1, writtenRows: 0 });
  });

  it("writes nothing when the preview is cancelled", async () => {
    const created = await createJob([
      ["Поклейка обоев", "м²", "300", "", "", "", ""],
    ]);

    expect(await imports.cancelPriceImportJob("user-a", created.jobId)).toBe(
      true,
    );
    expect(await priceItems.listPriceItems("user-a")).toEqual([]);
    expect(await imports.getPriceImportJob("user-a", created.jobId)).toBeNull();
    expect(await db.select().from(priceSchema.priceImportRow)).toEqual([]);
  });

  it("answers a foreign job as missing", async () => {
    await seedUser("user-b");
    const created = await createJob([
      ["Поклейка обоев", "м²", "300", "", "", "", ""],
    ]);

    expect(await imports.getPriceImportJob("user-b", created.jobId)).toBeNull();
    expect(
      await imports.confirmPriceImportJob("user-b", created.jobId, "skip"),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await imports.cancelPriceImportJob("user-b", created.jobId)).toBe(
      false,
    );
    expect(await priceItems.listPriceItems("user-a")).toEqual([]);
  });
});

describe("a large import", () => {
  const rows = Array.from({ length: 501 }, (_, index) => [
    "Работа " + index,
    "шт.",
    "100",
    "",
    "",
    "",
    "",
  ]);

  it("is parsed and written by the tick, not by the request", async () => {
    const created = await createJob(rows);

    expect(created.state).toBe("pending");
    expect(await priceItems.listPriceItems("user-a")).toEqual([]);

    await imports.runPriceImportTick();

    const ready = await imports.getPriceImportJob("user-a", created.jobId);

    expect(ready?.job).toMatchObject({ state: "ready", okRows: 501 });

    expect(
      await imports.confirmPriceImportJob("user-a", created.jobId, "skip"),
    ).toEqual({ ok: true, mode: "queued" });

    expect(
      (await imports.getPriceImportJob("user-a", created.jobId))?.job.state,
    ).toBe("writing");
    expect(await priceItems.listPriceItems("user-a")).toEqual([]);

    await imports.runPriceImportTick();

    const done = await imports.getPriceImportJob("user-a", created.jobId);

    expect(done?.job).toMatchObject({
      state: "completed",
      writtenRows: 501,
    });
    expect(await priceItems.listPriceItems("user-a")).toHaveLength(501);
  });
});

describe("unreadable uploads", () => {
  it("refuses an empty file before it creates a job", async () => {
    const result = await imports.createPriceImportJob(
      "user-a",
      { fileName: "empty.csv", mimeType: "text/csv", bytes: new Uint8Array() },
      "work",
    );

    expect(result).toEqual({ ok: false, error: "Файл пуст." });
  });
});
