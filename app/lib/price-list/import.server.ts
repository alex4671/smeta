import { randomUUID } from "node:crypto";

import { and, asc, count, desc, eq, isNull, ne } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  priceImportJob,
  priceImportRow,
  priceItem,
  type PriceImportDuplicatePolicy,
  type PriceImportState,
} from "../db/price-list-schema";
import { decodeCsvBytes, parseCsv } from "./import-csv";
import { checkImportFile } from "./import-file";
import {
  buildImportRows,
  priceItemKey,
  type ImportRowResult,
} from "./import-rows";
import {
  guessColumnMapping,
  sheetToDrafts,
  validateColumnMapping,
  type ColumnMapping,
  type ImportSheet,
} from "./import-sheet";
import {
  isPriceItemKind,
  normalizePriceItemName,
  type PriceItemKind,
} from "./price-items";

/**
 * The import job lifecycle.
 *
 * | step | state |
 * | --- | --- |
 * | upload stored, mapping not chosen yet | pending |
 * | the tick or the upload request is parsing it | processing |
 * | preview built, waiting for the user | ready |
 * | confirmed, the tick is writing the lines | writing |
 * | done | completed |
 * | unreadable file | failed |
 *
 * A small file (<= `IMPORT_INLINE_MAX_ROWS`) is parsed inside the upload
 * request and written inside the confirm request, in one transaction. A larger
 * one is only stored at upload, then parsed and written in batches by the
 * in-process tick modelled on the billing scheduler, so an import never holds
 * an HTTP request open.
 */

/** Up to this many data rows, one transaction is honest and fast. */
export const IMPORT_INLINE_MAX_ROWS = 500;

/** The tick writes at most this many lines per transaction. */
export const IMPORT_WRITE_BATCH_SIZE = 200;

/** How much of the job the page shows. */
export const IMPORT_PREVIEW_ROWS = 20;
export const IMPORT_PROBLEM_ROWS = 50;

const MAX_PENDING_PER_TICK = 10;
const MAX_WRITING_PER_TICK = 10;
/** 10 x 200 lines is a 2 000-row pass: a big file finishes in seconds, not minutes. */
const MAX_BATCHES_PER_JOB_TICK = 10;
const INSERT_CHUNK = 100;

export type PriceImportJobRow = typeof priceImportJob.$inferSelect;
export type PriceImportLineRow = typeof priceImportRow.$inferSelect;

export type CreateImportJobInput = {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
};

export type CreateImportJobResult =
  | { ok: true; jobId: string; state: PriceImportState }
  | { ok: false; error: string };

export type ConfirmImportResult =
  | { ok: true; mode: "inline" | "queued" }
  | { ok: false; reason: "policy_required" | "not_ready" | "not_found" };

export type SaveMappingResult =
  | { ok: true; state: PriceImportState }
  | {
      ok: false;
      reason: "not_found" | "completed" | "invalid";
      error?: string;
    };

export type PriceImportJobView = {
  job: PriceImportJobRow;
  headers: string[];
  mapping: ColumnMapping;
  preview: PriceImportLineRow[];
  problems: PriceImportLineRow[];
  duplicates: PriceImportLineRow[];
};

function readJson<T>(value: string | null, fallback: T): T {
  if (value === null) return fallback;

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function parseMapping(value: string | null): ColumnMapping | null {
  if (value === null) return null;

  try {
    const parsed = JSON.parse(value) as ColumnMapping;

    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

function mappingIsReady(job: PriceImportJobRow): boolean {
  const mapping = parseMapping(job.mapping);

  if (!mapping) return false;

  const headers = readJson<string[]>(job.headers, []);

  return validateColumnMapping(mapping, headers.length).ok;
}

/**
 * Read a stored job into the plain sheet shape the rest of the importer uses.
 * The source bytes are the only thing kept from the upload, so a job can be
 * re-parsed when the user changes the mapping.
 */
async function readJobSheet(job: PriceImportJobRow): Promise<{
  sheet: ImportSheet;
  delimiter: string | null;
}> {
  if (job.format === "xlsx") {
    const { readXlsxSheet } = await import("./import-xlsx.server");

    return { sheet: await readXlsxSheet(job.source), delimiter: null };
  }

  const parsed = parseCsv(decodeCsvBytes(job.source));
  const [headers = [], ...rows] = parsed.rows;

  return { sheet: { headers, rows }, delimiter: parsed.delimiter };
}

async function findJob(
  userId: string,
  jobId: string,
): Promise<PriceImportJobRow | null> {
  const [job] = await db
    .select()
    .from(priceImportJob)
    .where(and(eq(priceImportJob.id, jobId), eq(priceImportJob.userId, userId)))
    .limit(1);

  return job ?? null;
}

/**
 * Validate, store the source and build the first preview. A file the parser
 * cannot open is refused here with a sentence, before a job row exists, so a
 * broken upload cannot leave a half-alive job that the tick retries forever.
 */
export async function createPriceImportJob(
  userId: string,
  input: CreateImportJobInput,
  defaultKind: PriceItemKind,
): Promise<CreateImportJobResult> {
  const check = checkImportFile({
    name: input.fileName,
    mime: input.mimeType,
    bytes: input.bytes,
  });

  if (!check.ok) return { ok: false, error: check.error };

  if (!isPriceItemKind(defaultKind)) {
    return { ok: false, error: "Выберите вид позиции по умолчанию." };
  }

  let sheet: ImportSheet;
  let delimiter: string | null = null;

  try {
    const read = await readJobBytes(check.format, input.bytes);

    sheet = read.sheet;
    delimiter = read.delimiter;
  } catch {
    return {
      ok: false,
      error:
        check.format === "xlsx"
          ? "Не удалось прочитать файл Excel. Сохраните книгу как .xlsx и повторите."
          : "Не удалось прочитать CSV-файл.",
    };
  }

  if (sheet.headers.length === 0) {
    return { ok: false, error: "В файле нет строки заголовков." };
  }

  const id = randomUUID();
  const mapping = guessColumnMapping(sheet.headers);
  const rawRows = sheet.rows.length;

  await db.insert(priceImportJob).values({
    id,
    userId,
    fileName: input.fileName.split(/[\\/]/).pop() ?? input.fileName,
    format: check.format,
    mimeType: input.mimeType,
    sizeBytes: input.bytes.length,
    source: Buffer.from(input.bytes),
    headers: JSON.stringify(sheet.headers),
    mapping: JSON.stringify(mapping),
    delimiter,
    defaultKind,
    state: "pending",
    totalRows: rawRows,
  });

  const job = await findJob(userId, id);

  if (!job) return { ok: false, error: "Не удалось создать задание импорта." };

  // A small file is parsed while the user is still on the request: the preview
  // is the point of the upload. A large one waits for the tick.
  if (rawRows <= IMPORT_INLINE_MAX_ROWS && mappingIsReady(job)) {
    await processPriceImportJob(id, { sheet, delimiter });
  }

  const current = await findJob(userId, id);

  return { ok: true, jobId: id, state: current?.state ?? "pending" };
}

async function readJobBytes(
  format: "csv" | "xlsx",
  bytes: Uint8Array,
): Promise<{ sheet: ImportSheet; delimiter: string | null }> {
  if (format === "xlsx") {
    // Imported lazily: a CSV job and its tests must not pay for the ExcelJS
    // graph, which is only needed when an .xlsx is actually opened.
    const { readXlsxSheet } = await import("./import-xlsx.server");

    return { sheet: await readXlsxSheet(bytes), delimiter: null };
  }

  const parsed = parseCsv(decodeCsvBytes(bytes));
  const [headers = [], ...rows] = parsed.rows;

  return { sheet: { headers, rows }, delimiter: parsed.delimiter };
}

/**
 * Parse one pending job and store its preview lines. The conditional update
 * is the claim, so two overlapping ticks cannot build the same preview twice.
 * An invalid mapping is not a failure: the page asks the user to choose the
 * columns, and the tick leaves the job pending until then.
 */
export async function processPriceImportJob(
  jobId: string,
  parsed?: { sheet: ImportSheet; delimiter: string | null },
): Promise<boolean> {
  const now = new Date();
  const claimed = await db
    .update(priceImportJob)
    .set({ state: "processing", updatedAt: now })
    .where(
      and(eq(priceImportJob.id, jobId), eq(priceImportJob.state, "pending")),
    )
    .run();

  if (claimed.changes !== 1) return false;

  const [job] = await db
    .select()
    .from(priceImportJob)
    .where(eq(priceImportJob.id, jobId))
    .limit(1);

  if (!job) return false;

  try {
    const read = parsed ?? (await readJobSheet(job));
    const mapping =
      parseMapping(job.mapping) ?? guessColumnMapping(read.sheet.headers);
    const validated = validateColumnMapping(mapping, read.sheet.headers.length);

    if (!validated.ok) {
      await db
        .update(priceImportJob)
        .set({
          state: "pending",
          headers: JSON.stringify(read.sheet.headers),
          mapping: JSON.stringify(mapping),
          updatedAt: now,
        })
        .where(eq(priceImportJob.id, jobId))
        .run();

      return false;
    }

    const drafts = sheetToDrafts(read.sheet, validated.value);
    const existing = await db
      .select({
        id: priceItem.id,
        kind: priceItem.kind,
        normalizedName: priceItem.normalizedName,
        unit: priceItem.unit,
      })
      .from(priceItem)
      .where(eq(priceItem.userId, job.userId));
    const kind = isPriceItemKind(job.defaultKind) ? job.defaultKind : "work";
    const rows = buildImportRows(drafts, existing, kind);

    db.transaction((tx) => {
      tx.delete(priceImportRow).where(eq(priceImportRow.jobId, jobId)).run();

      for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
        tx.insert(priceImportRow)
          .values(
            rows
              .slice(start, start + INSERT_CHUNK)
              .map((row) => lineValues(jobId, row)),
          )
          .run();
      }

      tx.update(priceImportJob)
        .set({
          state: "ready",
          headers: JSON.stringify(read.sheet.headers),
          mapping: JSON.stringify(validated.value),
          delimiter: read.delimiter,
          totalRows: rows.length,
          okRows: rows.filter((row) => row.status === "ok").length,
          duplicateRows: rows.filter((row) => row.status === "duplicate")
            .length,
          errorRows: rows.filter((row) => row.status === "error").length,
          writtenRows: 0,
          updatedRows: 0,
          skippedRows: 0,
          failureReason: null,
          processedAt: now,
          completedAt: null,
          updatedAt: now,
        })
        .where(eq(priceImportJob.id, jobId))
        .run();
    });

    return true;
  } catch (error) {
    await db
      .update(priceImportJob)
      .set({
        state: "failed",
        failureReason:
          error instanceof Error
            ? error.message
            : "Не удалось прочитать файл импорта.",
        updatedAt: now,
      })
      .where(eq(priceImportJob.id, jobId))
      .run();

    return false;
  }
}

function lineValues(jobId: string, row: ImportRowResult) {
  return {
    id: randomUUID(),
    jobId,
    rowNumber: row.rowNumber,
    status: row.status,
    kind: row.input?.kind ?? null,
    name: row.input?.name ?? null,
    normalizedName: row.input ? normalizePriceItemName(row.input.name) : null,
    unit: row.input?.unit ?? null,
    priceMinor: row.input?.priceMinor ?? null,
    costMinor: row.input?.costMinor ?? null,
    category: row.input?.category ?? null,
    sku: row.input?.sku ?? null,
    supplier: row.input?.supplier ?? null,
    error: row.error,
    existingItemId: row.existingItemId,
    duplicateOfRow: row.duplicateOfRow,
    writtenItemId: null,
    processedAt: null,
  };
}

/** Change the mapping and rebuild the preview from the stored source. */
export async function savePriceImportMapping(
  userId: string,
  jobId: string,
  mapping: ColumnMapping,
): Promise<SaveMappingResult> {
  const job = await findJob(userId, jobId);

  if (!job) return { ok: false, reason: "not_found" };
  if (job.state === "completed" || job.state === "writing") {
    return { ok: false, reason: "completed" };
  }

  const headers = readJson<string[]>(job.headers, []);
  const validated = validateColumnMapping(mapping, headers.length);

  if (!validated.ok) {
    return { ok: false, reason: "invalid", error: validated.error };
  }

  const now = new Date();

  db.transaction((tx) => {
    tx.delete(priceImportRow).where(eq(priceImportRow.jobId, jobId)).run();
    tx.update(priceImportJob)
      .set({
        mapping: JSON.stringify(validated.value),
        state: "pending",
        duplicatePolicy: null,
        okRows: 0,
        duplicateRows: 0,
        errorRows: 0,
        writtenRows: 0,
        updatedRows: 0,
        skippedRows: 0,
        failureReason: null,
        processedAt: null,
        completedAt: null,
        updatedAt: now,
      })
      .where(eq(priceImportJob.id, jobId))
      .run();
  });

  if (job.totalRows <= IMPORT_INLINE_MAX_ROWS) {
    await processPriceImportJob(jobId);
  }

  const current = await findJob(userId, jobId);

  return { ok: true, state: current?.state ?? "pending" };
}

/**
 * Confirm the reviewed preview. The duplicate choice is required only when
 * the file actually has duplicates, but it is never defaulted for the user:
 * "skip" and "update" are two different decisions about their price list.
 */
export async function confirmPriceImportJob(
  userId: string,
  jobId: string,
  policy: PriceImportDuplicatePolicy | null,
): Promise<ConfirmImportResult> {
  const job = await findJob(userId, jobId);

  if (!job) return { ok: false, reason: "not_found" };
  if (job.state !== "ready") return { ok: false, reason: "not_ready" };
  if (job.duplicateRows > 0 && policy === null) {
    return { ok: false, reason: "policy_required" };
  }

  const chosen: PriceImportDuplicatePolicy = policy ?? "skip";

  if (job.totalRows <= IMPORT_INLINE_MAX_ROWS) {
    await writeImportLines(jobId, chosen, Number.MAX_SAFE_INTEGER);

    return { ok: true, mode: "inline" };
  }

  await db
    .update(priceImportJob)
    .set({
      state: "writing",
      duplicatePolicy: chosen,
      updatedAt: new Date(),
    })
    .where(eq(priceImportJob.id, jobId))
    .run();

  return { ok: true, mode: "queued" };
}

/**
 * Write the next batch of reviewed lines. The catalogue is read once per
 * batch, inside the transaction, so a position the user added after the
 * preview is still seen as a duplicate instead of failing the unique index.
 */
async function writeImportLines(
  jobId: string,
  policy: PriceImportDuplicatePolicy,
  limit: number,
): Promise<number> {
  const [job] = await db
    .select()
    .from(priceImportJob)
    .where(eq(priceImportJob.id, jobId))
    .limit(1);

  if (!job) return 0;

  const pendingRows = await db
    .select()
    .from(priceImportRow)
    .where(
      and(
        eq(priceImportRow.jobId, jobId),
        isNull(priceImportRow.processedAt),
        ne(priceImportRow.status, "error"),
      ),
    )
    .orderBy(asc(priceImportRow.rowNumber))
    .limit(limit);

  if (pendingRows.length === 0) {
    await completeJob(jobId);

    return 0;
  }

  const now = new Date();
  let written = 0;
  let updated = 0;
  let skipped = 0;

  // "Update" changes only the columns this file actually maps. A CSV with
  // just name/unit/price must not wipe cost, category, SKU or supplier that
  // the contractor keeps in the catalogue.
  const mapping = parseMapping(job.mapping);

  db.transaction((tx) => {
    const catalogue = new Map<string, string>();

    for (const item of tx
      .select({
        id: priceItem.id,
        kind: priceItem.kind,
        normalizedName: priceItem.normalizedName,
        unit: priceItem.unit,
      })
      .from(priceItem)
      .where(eq(priceItem.userId, job.userId))
      .all()) {
      catalogue.set(
        priceItemKey(item.kind, item.normalizedName, item.unit),
        item.id,
      );
    }

    for (const row of pendingRows) {
      const input = row.name ? row : null;
      const key =
        input === null
          ? null
          : priceItemKey(
              row.kind ?? "",
              row.normalizedName ?? "",
              row.unit ?? "",
            );
      const existingId = key === null ? undefined : catalogue.get(key);

      if (input !== null && existingId !== undefined) {
        if (policy === "update") {
          const patch: Partial<typeof priceItem.$inferInsert> = {
            priceMinor: row.priceMinor ?? 0,
            updatedAt: now,
          };

          // An old mapping can be a partial JSON object: a missing key is
          // undefined, not null, and must not wipe the stored value.
          if (typeof mapping?.cost === "number") {
            patch.costMinor = row.costMinor ?? 0;
          }

          if (typeof mapping?.category === "number") {
            patch.category = row.category ?? "";
          }

          if (typeof mapping?.sku === "number") patch.sku = row.sku;
          if (typeof mapping?.supplier === "number")
            patch.supplier = row.supplier;

          tx.update(priceItem)
            .set(patch)
            .where(eq(priceItem.id, existingId))
            .run();
          updated += 1;
        } else {
          skipped += 1;
        }

        tx.update(priceImportRow)
          .set({ processedAt: now, writtenItemId: existingId })
          .where(eq(priceImportRow.id, row.id))
          .run();
        continue;
      }

      const id = randomUUID();

      tx.insert(priceItem)
        .values({
          id,
          userId: job.userId,
          kind: row.kind ?? "work",
          name: row.name ?? "",
          normalizedName: row.normalizedName ?? "",
          unit: row.unit ?? "",
          priceMinor: row.priceMinor ?? 0,
          costMinor: row.costMinor ?? 0,
          category: row.category ?? "",
          sku: row.sku,
          supplier: row.supplier,
        })
        .run();
      written += 1;

      if (key !== null) catalogue.set(key, id);

      tx.update(priceImportRow)
        .set({ processedAt: now, writtenItemId: id })
        .where(eq(priceImportRow.id, row.id))
        .run();
    }

    tx.update(priceImportJob)
      .set({
        writtenRows: job.writtenRows + written,
        updatedRows: job.updatedRows + updated,
        skippedRows: job.skippedRows + skipped,
        duplicatePolicy: policy,
        updatedAt: now,
      })
      .where(eq(priceImportJob.id, jobId))
      .run();
  });

  const [remaining] = await db
    .select({ total: count() })
    .from(priceImportRow)
    .where(
      and(
        eq(priceImportRow.jobId, jobId),
        isNull(priceImportRow.processedAt),
        ne(priceImportRow.status, "error"),
      ),
    );

  if ((remaining?.total ?? 0) === 0) await completeJob(jobId);

  return pendingRows.length;
}

async function completeJob(jobId: string): Promise<void> {
  await db
    .update(priceImportJob)
    .set({
      state: "completed",
      completedAt: new Date(),
      updatedAt: new Date(),
      // The source file is no longer needed: the preview and the report are
      // stored rows, and a completed import cannot be re-mapped. Clearing it
      // keeps the upload out of the database for longer than the job lives.
      source: Buffer.alloc(0),
    })
    .where(eq(priceImportJob.id, jobId))
    .run();
}

/** Cancelling forgets the job and its source; it never touches the catalogue. */
export async function cancelPriceImportJob(
  userId: string,
  jobId: string,
): Promise<boolean> {
  const result = await db
    .delete(priceImportJob)
    .where(and(eq(priceImportJob.id, jobId), eq(priceImportJob.userId, userId)))
    .run();

  return result.changes > 0;
}

export async function getPriceImportJob(
  userId: string,
  jobId: string,
): Promise<PriceImportJobView | null> {
  const job = await findJob(userId, jobId);

  if (!job) return null;

  const headers = readJson<string[]>(job.headers, []);
  const [preview, problems, duplicates] = await Promise.all([
    db
      .select()
      .from(priceImportRow)
      .where(eq(priceImportRow.jobId, jobId))
      .orderBy(asc(priceImportRow.rowNumber))
      .limit(IMPORT_PREVIEW_ROWS),
    db
      .select()
      .from(priceImportRow)
      .where(
        and(
          eq(priceImportRow.jobId, jobId),
          eq(priceImportRow.status, "error"),
        ),
      )
      .orderBy(asc(priceImportRow.rowNumber))
      .limit(IMPORT_PROBLEM_ROWS),
    db
      .select()
      .from(priceImportRow)
      .where(
        and(
          eq(priceImportRow.jobId, jobId),
          eq(priceImportRow.status, "duplicate"),
        ),
      )
      .orderBy(asc(priceImportRow.rowNumber))
      .limit(IMPORT_PROBLEM_ROWS),
  ]);

  return {
    job,
    headers,
    mapping: parseMapping(job.mapping) ?? guessColumnMapping(headers),
    preview,
    problems,
    duplicates,
  };
}

export async function listPriceImportJobs(
  userId: string,
  limit = 10,
): Promise<PriceImportJobRow[]> {
  return db
    .select()
    .from(priceImportJob)
    .where(eq(priceImportJob.userId, userId))
    .orderBy(desc(priceImportJob.createdAt), desc(priceImportJob.id))
    .limit(limit);
}

export type ImportTickResult = {
  /** Jobs whose preview was built by this pass. */
  processed: number;
  /** Write batches that ran by this pass. */
  batches: number;
};

/**
 * One pass of the import clock: build pending previews, then advance
 * confirmed large imports by one batch each. Both phases are bounded, and a
 * job whose mapping is not chosen yet is left for the page, not retried.
 */
export async function runPriceImportTick(): Promise<ImportTickResult> {
  const pending = await db
    .select()
    .from(priceImportJob)
    .where(eq(priceImportJob.state, "pending"))
    .orderBy(asc(priceImportJob.createdAt))
    .limit(MAX_PENDING_PER_TICK);

  let processed = 0;

  for (const job of pending) {
    if (!mappingIsReady(job)) continue;

    if (await processPriceImportJob(job.id)) processed += 1;
  }

  const writing = await db
    .select()
    .from(priceImportJob)
    .where(eq(priceImportJob.state, "writing"))
    .orderBy(asc(priceImportJob.updatedAt))
    .limit(MAX_WRITING_PER_TICK);

  let batches = 0;

  for (const job of writing) {
    for (let pass = 0; pass < MAX_BATCHES_PER_JOB_TICK; pass += 1) {
      const written = await writeImportLines(
        job.id,
        job.duplicatePolicy ?? "skip",
        IMPORT_WRITE_BATCH_SIZE,
      );

      batches += 1;

      if (written < IMPORT_WRITE_BATCH_SIZE) break;
    }
  }

  return { processed, batches };
}
