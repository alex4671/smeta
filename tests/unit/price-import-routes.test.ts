process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import {
  action as uploadAction,
  loader as uploadLoader,
} from "../../app/routes/_app.price-list.import";
import {
  action as jobAction,
  loader as jobLoader,
} from "../../app/routes/_app.price-list.import_.$id";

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

type Handler = (args: unknown) => Promise<unknown>;

function csv(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) =>
      row
        .map((cell) =>
          /[",;\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell,
        )
        .join(";"),
    )
    .join("\n");
}

function csvBytes(rows: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(csv(rows));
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

function uploadForm(
  rows: readonly (readonly string[])[],
  name = "price.csv",
  mime = "text/csv",
): FormData {
  const form = new FormData();

  form.set("intent", "upload");
  form.set("defaultKind", "work");
  form.set("file", new File([csv([HEADER, ...rows])], name, { type: mime }));

  return form;
}

async function post(
  handler: unknown,
  form: FormData | Record<string, string>,
  options: { url?: string; params?: Record<string, string> } = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  const body =
    form instanceof FormData
      ? form
      : Object.entries(form).reduce((data, [key, value]) => {
          data.set(key, value);
          return data;
        }, new FormData());

  try {
    const result = await (handler as Handler)({
      request: new Request(
        options.url ?? "http://localhost/price-list/import",
        {
          method: "POST",
          body,
        },
      ),
      params: options.params ?? {},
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

function statusOf(result: unknown): number {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function jobIdOf(outcome: { thrown?: Response }): string {
  const location = outcome.thrown?.headers.get("location") ?? "";

  expect(outcome.thrown?.status).toBe(302);
  expect(location).toMatch(/^\/price-list\/import\/[0-9a-f-]{36}$/);

  return location.split("/").pop()!;
}

async function createPriceItem(name = "Укладка плитки", unit = "м²") {
  const result = await priceItems.createPriceItem("user-a", {
    kind: "work",
    name,
    unit,
    priceMinor: 120_000,
    costMinor: 70_000,
    category: "Плитка",
    sku: null,
    supplier: null,
  });

  if (!result.ok) throw new Error("not created");

  return result.id;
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
  await db.insert(authSchema.user).values({
    id: "user-a",
    name: "Ada",
    email: "user-a@example.com",
    emailVerified: false,
  });
});

describe("price import upload route", () => {
  it("stores the file, builds a preview and redirects to the job", async () => {
    const outcome = await post(
      uploadAction,
      uploadForm([
        ["Укладка плитки", "м²", "1200", "700", "Плитка", "", ""],
        ["Поклейка обоев", "м²", "300", "", "", "", ""],
      ]),
    );
    const jobId = jobIdOf(outcome);
    const view = await imports.getPriceImportJob("user-a", jobId);

    expect(view?.job).toMatchObject({
      state: "ready",
      fileName: "price.csv",
      totalRows: 2,
      okRows: 2,
    });
  });

  it("refuses an unsupported file before creating a job", async () => {
    const outcome = await post(
      uploadAction,
      uploadForm([["x"]], "price.pdf", "application/pdf"),
    );

    expect(statusOf(outcome.result)).toBe(400);
    expect(dataOf(outcome.result).error).toContain(".csv");
    expect(await db.select().from(priceSchema.priceImportJob)).toEqual([]);
  });

  it("answers a missing file with a sentence, not a crash", async () => {
    const form = new FormData();

    form.set("intent", "upload");

    const outcome = await post(uploadAction, form);

    expect(statusOf(outcome.result)).toBe(400);
    expect(dataOf(outcome.result).error).toBe("Выберите файл прайса.");
  });

  it("lists the owner's recent jobs in the loader", async () => {
    const outcome = await post(
      uploadAction,
      uploadForm([["Поклейка обоев", "м²", "300", "", "", "", ""]]),
    );

    jobIdOf(outcome);

    const loaded = (await (uploadLoader as Handler)({
      request: new Request("http://localhost/price-list/import"),
      params: {},
      context: {},
    })) as { jobs: { fileName: string }[] };

    expect(loaded.jobs).toMatchObject([{ fileName: "price.csv" }]);
  });
});

describe("price import job route", () => {
  it("applies a mapping chosen by the user", async () => {
    const form = new FormData();

    form.set("intent", "upload");
    form.set("defaultKind", "work");
    form.set(
      "file",
      new File(
        [
          csv([
            ["A", "B", "C"],
            ["Поклейка обоев", "м²", "300"],
          ]),
        ],
        "no-hints.csv",
        { type: "text/csv" },
      ),
    );

    const uploaded = await post(uploadAction, form);
    const jobId = jobIdOf(uploaded);

    expect((await imports.getPriceImportJob("user-a", jobId))?.job.state).toBe(
      "pending",
    );

    const outcome = await post(
      jobAction,
      {
        intent: "map",
        map_name: "0",
        map_unit: "1",
        map_price: "2",
        map_cost: "",
        map_category: "",
        map_sku: "",
        map_supplier: "",
        map_kind: "",
      },
      {
        url: "http://localhost/price-list/import/" + jobId,
        params: { id: jobId },
      },
    );

    expect(outcome.thrown?.status).toBe(302);

    const view = await imports.getPriceImportJob("user-a", jobId);

    expect(view?.job).toMatchObject({
      state: "ready",
      okRows: 1,
      errorRows: 0,
    });
  });

  it("confirms with the chosen duplicate policy and writes the rows", async () => {
    await createPriceItem();
    const uploaded = await post(
      uploadAction,
      uploadForm([
        ["Укладка плитки", "м²", "1300", "", "", "", ""],
        ["Поклейка обоев", "м²", "300", "", "", "", ""],
      ]),
    );
    const jobId = jobIdOf(uploaded);

    const outcome = await post(
      jobAction,
      { intent: "confirm", duplicatePolicy: "skip" },
      {
        url: "http://localhost/price-list/import/" + jobId,
        params: { id: jobId },
      },
    );

    expect(outcome.thrown?.status).toBe(302);
    expect(outcome.thrown?.headers.get("location")).toBe(
      "/price-list/import/" + jobId + "?confirmed=1",
    );

    const items = await priceItems.listPriceItems("user-a");

    expect(items).toHaveLength(2);
    expect(
      items.find((item) => item.name === "Укладка плитки")?.priceMinor,
    ).toBe(120_000);
  });

  it("refuses to confirm duplicates without a choice", async () => {
    await createPriceItem();
    const uploaded = await post(
      uploadAction,
      uploadForm([["Укладка плитки", "м²", "1300", "", "", "", ""]]),
    );
    const jobId = jobIdOf(uploaded);

    const outcome = await post(
      jobAction,
      { intent: "confirm", duplicatePolicy: "" },
      {
        url: "http://localhost/price-list/import/" + jobId,
        params: { id: jobId },
      },
    );

    expect(statusOf(outcome.result)).toBe(400);
    expect(dataOf(outcome.result).error).toContain("дубликатами");
    expect(await priceItems.listPriceItems("user-a")).toHaveLength(1);
  });

  it("cancels without writing anything", async () => {
    const uploaded = await post(
      uploadAction,
      uploadForm([["Поклейка обоев", "м²", "300", "", "", "", ""]]),
    );
    const jobId = jobIdOf(uploaded);

    const outcome = await post(
      jobAction,
      { intent: "cancel" },
      {
        url: "http://localhost/price-list/import/" + jobId,
        params: { id: jobId },
      },
    );

    expect(outcome.thrown?.headers.get("location")).toBe(
      "/price-list/import?canceled=1",
    );
    expect(await priceItems.listPriceItems("user-a")).toEqual([]);
    expect(await imports.getPriceImportJob("user-a", jobId)).toBeNull();
  });

  it("renders the preview through the loader", async () => {
    const uploaded = await post(
      uploadAction,
      uploadForm([
        ["Укладка плитки", "м²", "1200", "700", "Плитка", "", ""],
        ["Плохая", "м²", "нет", "", "", "", ""],
      ]),
    );
    const jobId = jobIdOf(uploaded);

    const loaded = (await (jobLoader as Handler)({
      request: new Request("http://localhost/price-list/import/" + jobId),
      params: { id: jobId },
      context: {},
    })) as {
      job: { state: string; errorRows: number };
      preview: { rowNumber: number; status: string; error: string | null }[];
      problems: { rowNumber: number; error: string }[];
    };

    expect(loaded.job).toMatchObject({ state: "ready", errorRows: 1 });
    expect(loaded.preview.map((row) => row.status)).toEqual(["ok", "error"]);
    expect(loaded.problems[0]).toMatchObject({
      rowNumber: 3,
      error: "Цена — число в рублях до двух знаков после запятой.",
    });
  });

  it("answers a foreign job with 404", async () => {
    await db.insert(authSchema.user).values({
      id: "user-b",
      name: "Bob",
      email: "user-b@example.com",
      emailVerified: false,
    });
    const foreign = await imports.createPriceImportJob(
      "user-b",
      {
        fileName: "foreign.csv",
        mimeType: "text/csv",
        bytes: csvBytes([
          HEADER,
          ["Поклейка обоев", "м²", "300", "", "", "", ""],
        ]),
      },
      "work",
    );

    if (!foreign.ok) throw new Error(foreign.error);

    const outcome = await post(
      jobAction,
      { intent: "cancel" },
      {
        url: "http://localhost/price-list/import/" + foreign.jobId,
        params: { id: foreign.jobId },
      },
    );

    expect(outcome.thrown?.status).toBe(404);
    expect(
      await imports.getPriceImportJob("user-b", foreign.jobId),
    ).not.toBeNull();
    expect(await imports.getPriceImportJob("user-a", foreign.jobId)).toBeNull();
  });
});
