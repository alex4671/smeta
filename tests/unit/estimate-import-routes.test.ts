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
  action as indexAction,
  loader as indexLoader,
} from "../../app/routes/_app.estimates.import";
import {
  action as detailAction,
  loader as detailLoader,
} from "../../app/routes/_app.estimates.import_.$id";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type ImportSchema = typeof import("../../app/lib/db/estimate-import-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type ImportServer = typeof import("../../app/lib/ai/estimate-import.server");
type EstimateImportRowView =
  import("../../app/lib/ai/estimate-import.server").EstimateImportRowView;

let db: Db;
let authSchema: AuthSchema;
let aiSchema: AiSchema;
let importSchema: ImportSchema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let estimates: Estimates;
let importServer: ImportServer;

const CSV = [
  "Наименование;Ед.;Кол-во;Цена",
  "Укладка плитки;м2;12;1200,50",
  "Керамогранит;м2;14;850",
].join("\n");
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n");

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

async function runBody(
  handler: unknown,
  body: FormData,
  params: Record<string, string> = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    const result = await (handler as RouteHandler)({
      request: new Request("http://localhost/estimates/import", {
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

async function run(
  handler: unknown,
  fields: Record<string, string | string[]>,
  params: Record<string, string> = {},
) {
  return runBody(handler, form(fields), params);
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

async function uploadCsv(): Promise<string> {
  const body = form({ intent: "upload" });

  body.set("file", new File([CSV], "old.csv", { type: "text/csv" }));

  const uploaded = await runBody(indexAction, body);
  const location = uploaded.thrown?.headers.get("location") ?? "";
  const jobId = location.split("/").at(-1) ?? "";

  if (!jobId) throw new Error("job not created");

  return jobId;
}

async function preview(jobId: string) {
  return (await (detailLoader as RouteHandler)({
    request: new Request("http://localhost/estimates/import/" + jobId),
    params: { id: jobId },
    context: {},
  })) as {
    job: { id: string; title: string };
    rows: EstimateImportRowView[];
    targets: Array<{ id: string; title: string }>;
    quota: { limit: number; used: number };
  };
}

function confirmFields(
  rows: Awaited<ReturnType<typeof preview>>["rows"],
  overrides: Record<string, string | string[]> = {},
): Record<string, string | string[]> {
  const fields: Record<string, string | string[]> = {
    intent: "confirm",
    rowCount: String(rows.length),
    targetEstimate: "1",
    title: "Старая смета",
    ...overrides,
  };

  rows.forEach((row, index) => {
    const prefix = "row-" + index + "-";

    fields[prefix + "number"] = String(row.rowNumber);
    fields[prefix + "kind"] = row.kind;
    fields[prefix + "name"] = row.name;
    fields[prefix + "unit"] = row.unit;
    fields[prefix + "quantity"] = row.quantity;
    fields[prefix + "price"] = row.price;
    fields[prefix + "section"] = row.section;
    fields[prefix + "accepted"] = row.accepted ? "1" : "";
  });

  return fields;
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
  estimates = await import("../../app/lib/estimates/estimates.server");
  importServer = await import("../../app/lib/ai/estimate-import.server");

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
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  vi.stubEnv("AI_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("estimate import routes", () => {
  it("uploads a csv, edits a row and confirms it into a new estimate", async () => {
    const jobId = await uploadCsv();
    const loaded = await preview(jobId);

    expect(loaded.rows).toHaveLength(2);
    expect(loaded.rows[0]).toMatchObject({
      name: "Укладка плитки",
      status: "ok",
      quantity: "12",
      accepted: true,
    });
    expect(loaded.quota).toMatchObject({ limit: 3, used: 1 });

    const rows = loaded.rows.map((row, index) =>
      index === 0 ? { ...row, quantity: "10" } : row,
    );
    const confirmed = await run(detailAction, confirmFields(rows), {
      id: jobId,
    });
    const location = confirmed.thrown?.headers.get("location") ?? "";

    expect(location).toMatch(/^\/estimates\/[0-9a-f-]{36}$/);
    const estimateId = location.split("/").at(-1) ?? "";
    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.title).toBe("Старая смета");
    expect(detail?.sections[0].items[0]).toMatchObject({
      name: "Укладка плитки",
      quantityMilli: 10_000,
      unitPriceMinor: 120_050,
    });
    expect(await importServer.getEstimateImportJob("user-a", jobId)).toBeNull();
  });

  it("revalidates an edited row and keeps the correction", async () => {
    const jobId = await uploadCsv();
    const loaded = await preview(jobId);
    const rows = loaded.rows.map((row, index) =>
      index === 0 ? { ...row, quantity: "не число" } : row,
    );
    const result = await run(
      detailAction,
      confirmFields(rows, { intent: "revalidate" }),
      { id: jobId },
    );
    const data = dataOf(result.result);

    expect(result.thrown).toBeUndefined();
    expect((data.rows as EstimateImportRowView[])[0]).toMatchObject({
      quantity: "не число",
      status: "error",
      accepted: true,
    });

    const reloaded = await preview(jobId);

    expect(reloaded.rows[0]).toMatchObject({
      quantity: "не число",
      status: "error",
    });
  });

  it("refuses a pdf with a sentence and does not create a job", async () => {
    const body = form({ intent: "upload" });

    body.set(
      "file",
      new File([PDF_BYTES], "old.pdf", { type: "application/pdf" }),
    );
    const result = await runBody(indexAction, body);

    expect(statusOf(result.result)).toBe(400);
    expect(dataOf(result.result).error).toContain("PDF");
    expect(await db.select().from(importSchema.estimateImportJob)).toEqual([]);
    expect(await db.select().from(aiSchema.aiCall)).toEqual([]);
  });

  it("cancels and leaves the catalogue untouched", async () => {
    const jobId = await uploadCsv();
    const canceled = await run(
      detailAction,
      { intent: "cancel" },
      { id: jobId },
    );

    expect(canceled.thrown?.status).toBe(302);
    expect(canceled.thrown?.headers.get("location")).toBe(
      "/estimates/import?canceled=1",
    );
    expect(await db.select().from(priceListSchema.priceItem)).toEqual([]);

    const loaded = (await (indexLoader as RouteHandler)({
      request: new Request("http://localhost/estimates/import?canceled=1"),
      params: {},
      context: {},
    })) as { canceled: boolean; jobs: unknown[] };

    expect(loaded.canceled).toBe(true);
    expect(loaded.jobs).toEqual([]);
  });

  it("answers a missing preview as 404", async () => {
    const missing = await (async () => {
      try {
        await (detailLoader as RouteHandler)({
          request: new Request("http://localhost/estimates/import/missing"),
          params: { id: "missing" },
          context: {},
        });
      } catch (error) {
        return error;
      }
    })();

    expect(missing).toBeInstanceOf(Response);
    expect((missing as Response).status).toBe(404);
  });
});
