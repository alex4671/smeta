import { randomUUID } from "node:crypto";

import { and, asc, count, desc, eq, gte, inArray, lt } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import { aiCall } from "../db/ai-schema";
import {
  estimateImportJob,
  estimateImportRow,
  type EstimateImportJobRow,
  type EstimateImportLineRow,
} from "../db/estimate-import-schema";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { priceItem } from "../db/price-list-schema";
import {
  assertEstimateCreationAllowedInTransaction,
  EstimateLimitError,
  type EstimateAccess,
} from "../estimates/estimate-access.server";
import { lineTotalMinor } from "../estimates/totals";
import { decodeCsvBytes, parseCsv } from "../price-list/import-csv";
import { cleanImportMoney } from "../price-list/import-rows";
import {
  normalizePriceItemName,
  type PriceItemKind,
} from "../price-list/price-items";
import { creatorForWorkspace } from "../team/team.server";
import { parseRubMinor } from "../utils/money";
import { parseQuantityMilli } from "../utils/quantity";
import { monthStart, recordAiCall } from "./ai.server";
import {
  ESTIMATE_IMPORT_DEFAULT_SECTION,
  ESTIMATE_IMPORT_MAX_ROWS,
  ESTIMATE_IMPORT_RETENTION_DAYS,
  ESTIMATE_IMPORT_SECTION_MAX,
  ESTIMATE_IMPORT_TITLE_MAX,
  buildEstimateImportRows,
  checkEstimateImportFile,
  cleanEstimateImportText,
  detectEstimateHeader,
  draftsFromEstimateSheet,
  estimateColumnsAreUsable,
  estimateImportCounts,
  estimateImportKey,
  estimateImportTitleFromFileName,
  mergeEstimateColumns,
  sanitizeEstimateColumns,
  type EstimateImportCounts,
  type EstimateImportDraft,
  type EstimateImportFormat,
  type EstimateImportRowResult,
  type ExistingEstimateImportItem,
} from "./estimate-import";
import { parseEstimateFileResponse, type AiProvider } from "./provider";
import { aiProviderFromEnv } from "./provider.server";
import { aiConfig, aiCostMicros } from "./config.server";

const DAY_MS = 24 * 60 * 60 * 1_000;
const INSERT_CHUNK = 100;
const MAX_DRAFTS = 20;

export type EstimateImportQuota = {
  limit: number;
  used: number;
  remaining: number;
};

export type EstimateImportRowView = EstimateImportRowResult & { id: string };

export type EstimateImportJobView = {
  job: EstimateImportJobRow;
  rows: EstimateImportRowView[];
  quota: EstimateImportQuota;
};

export type CreateEstimateImportResult =
  | {
      ok: true;
      jobId: string;
      counts: EstimateImportCounts;
      note: string | null;
      quota: EstimateImportQuota;
    }
  | {
      ok: false;
      reason: "file" | "quota" | "header" | "empty" | "parse" | "provider";
      error: string;
      quota: EstimateImportQuota;
    };

export type EstimateImportDeps = {
  provider?: AiProvider;
  now?: Date;
};

export type EstimateImportTargetInput = {
  rows: readonly EstimateImportDraft[];
  targetEstimate: boolean;
  targetPriceList: boolean;
  existingEstimateId: string | null;
  title: string;
  duplicatePolicy: "skip" | "update" | null;
};

export type EstimateImportConfirmResult =
  | {
      ok: true;
      estimateId: string | null;
      lineCount: number;
      writtenPriceItems: number;
      updatedPriceItems: number;
      skippedPriceItems: number;
    }
  | {
      ok: false;
      reason:
        | "not_found"
        | "invalid"
        | "empty"
        | "target"
        | "policy_required"
        | "limit"
        | "not_draft";
      message: string;
      rows?: EstimateImportRowView[];
      access?: EstimateAccess;
      quota: EstimateImportQuota;
    };

export type EstimateImportNote = {
  id: string;
  title: string;
  fileName: string;
  format: EstimateImportFormat;
  totalRows: number;
  createdAt: Date;
};

function shortError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown provider error";

  return error.message.replace(/\s+/gu, " ").slice(0, 300);
}

function safeFileName(fileName: string): string {
  return cleanEstimateImportText(fileName.split(/[\\/]/).pop() ?? "", 160);
}

function quotaFrom(limit: number, used: number): EstimateImportQuota {
  return { limit, used, remaining: Math.max(0, limit - used) };
}

export async function getEstimateImportQuota(
  userId: string,
  now: Date = new Date(),
): Promise<EstimateImportQuota> {
  const entitlements = await getEntitlements(userId, now);
  const [row] = await db
    .select({ value: count() })
    .from(aiCall)
    .where(
      and(
        eq(aiCall.userId, userId),
        eq(aiCall.kind, "estimate_import"),
        eq(aiCall.status, "ok"),
        eq(aiCall.charged, true),
        gte(aiCall.createdAt, monthStart(now)),
      ),
    );

  return quotaFrom(entitlements.limits.aiImportsPerMonth, row?.value ?? 0);
}

async function readRawRows(
  format: EstimateImportFormat,
  bytes: Uint8Array,
): Promise<string[][]> {
  if (format === "xlsx") {
    const { readXlsxRows } = await import("../price-list/import-xlsx.server");

    return readXlsxRows(bytes);
  }

  return parseCsv(decodeCsvBytes(bytes)).rows;
}

async function listExistingItems(
  userId: string,
): Promise<ExistingEstimateImportItem[]> {
  return db
    .select({
      id: priceItem.id,
      kind: priceItem.kind,
      normalizedName: priceItem.normalizedName,
      unit: priceItem.unit,
    })
    .from(priceItem)
    .where(eq(priceItem.userId, userId));
}

function rowNumberOrThrow(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("Invalid import row number.");
  }

  return value;
}

function rowValues(
  jobId: string,
  row: EstimateImportRowResult,
  position: number,
) {
  return {
    id: randomUUID(),
    jobId,
    rowNumber: rowNumberOrThrow(row.rowNumber),
    position,
    kind: row.kind,
    name: row.name,
    unit: row.unit,
    quantity: row.quantity,
    price: row.price,
    section: row.section,
    status: row.status,
    error: row.error,
    existingPriceItemId: row.existingPriceItemId,
    duplicateOfRow: row.duplicateOfRow,
    accepted: row.accepted,
  };
}

function parsedNumbers(row: { quantity: string; price: string }): {
  quantityMilli: number | null;
  priceMinor: number | null;
  totalMinor: number | null;
} {
  const quantityText = row.quantity.replace(/\s+/gu, "");
  const priceText = cleanImportMoney(row.price).replace(/\s+/gu, "");
  const quantityMilli =
    quantityText.length === 0 ? null : parseQuantityMilli(quantityText);
  const priceMinor = priceText.length === 0 ? null : parseRubMinor(priceText);
  let totalMinor: number | null = null;

  if (quantityMilli !== null && priceMinor !== null) {
    try {
      totalMinor = lineTotalMinor(quantityMilli, priceMinor);
    } catch {
      totalMinor = null;
    }
  }

  return { quantityMilli, priceMinor, totalMinor };
}

function rowToView(row: EstimateImportLineRow): EstimateImportRowView {
  const numbers = parsedNumbers(row);

  return {
    id: row.id,
    rowNumber: row.rowNumber,
    kind: row.kind === "material" ? "material" : "work",
    name: row.name,
    unit: row.unit,
    quantity: row.quantity,
    price: row.price,
    section: row.section,
    accepted: row.accepted,
    status:
      row.status === "duplicate" || row.status === "error" ? row.status : "ok",
    error: row.error,
    existingPriceItemId: row.existingPriceItemId,
    duplicateOfRow: row.duplicateOfRow,
    ...numbers,
  };
}

function rowPersistValues(
  jobId: string,
  row: EstimateImportRowView,
  position: number,
) {
  return {
    id: row.id,
    jobId,
    rowNumber: row.rowNumber,
    position,
    kind: row.kind,
    name: row.name,
    unit: row.unit,
    quantity: row.quantity,
    price: row.price,
    section: row.section,
    status: row.status,
    error: row.error,
    existingPriceItemId: row.existingPriceItemId,
    duplicateOfRow: row.duplicateOfRow,
    accepted: row.accepted,
  };
}

function countsValues(counts: EstimateImportCounts) {
  return {
    totalRows: counts.totalRows,
    okRows: counts.okRows,
    duplicateRows: counts.duplicateRows,
    errorRows: counts.errorRows,
  };
}

/**
 * Replace the stored preview with edited rows. A failed confirmation calls
 * this before returning, so the user's corrections survive a reload instead
 * of snapping back to the original file.
 */
async function persistRows(
  jobId: string,
  rows: readonly EstimateImportRowView[],
): Promise<void> {
  const values = rows.map((row, index) => rowPersistValues(jobId, row, index));
  const counts = estimateImportCounts(rows);

  db.transaction((tx) => {
    tx.delete(estimateImportRow)
      .where(eq(estimateImportRow.jobId, jobId))
      .run();

    for (let start = 0; start < values.length; start += INSERT_CHUNK) {
      tx.insert(estimateImportRow)
        .values(values.slice(start, start + INSERT_CHUNK))
        .run();
    }

    tx.update(estimateImportJob)
      .set({ ...countsValues(counts), updatedAt: new Date() })
      .where(eq(estimateImportJob.id, jobId))
      .run();
  });
}

function viewsFromResults(
  rows: readonly EstimateImportRowResult[],
): EstimateImportRowView[] {
  return rows.map((row) => ({ id: randomUUID(), ...row }));
}

export async function pruneEstimateImports(
  now: Date = new Date(),
  retentionDays: number = ESTIMATE_IMPORT_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  const result = await db
    .delete(estimateImportJob)
    .where(lt(estimateImportJob.createdAt, cutoff))
    .run();

  return result.changes;
}

async function findJob(
  userId: string,
  jobId: string,
  now: Date = new Date(),
): Promise<EstimateImportJobRow | null> {
  const [row] = await db
    .select()
    .from(estimateImportJob)
    .where(
      and(
        eq(estimateImportJob.id, jobId),
        eq(estimateImportJob.userId, userId),
      ),
    )
    .limit(1);

  if (!row) return null;

  const cutoff = new Date(
    now.getTime() - ESTIMATE_IMPORT_RETENTION_DAYS * DAY_MS,
  );

  if (row.createdAt.getTime() < cutoff.getTime()) {
    await db
      .delete(estimateImportJob)
      .where(eq(estimateImportJob.id, row.id))
      .run();

    return null;
  }

  return row;
}

export async function getEstimateImportJob(
  userId: string,
  jobId: string,
  now: Date = new Date(),
): Promise<EstimateImportJobView | null> {
  await pruneEstimateImports(now);

  const job = await findJob(userId, jobId, now);

  if (!job) return null;

  const rows = await db
    .select()
    .from(estimateImportRow)
    .where(eq(estimateImportRow.jobId, jobId))
    .orderBy(asc(estimateImportRow.position), asc(estimateImportRow.id));

  return {
    job,
    rows: rows.map(rowToView),
    quota: await getEstimateImportQuota(userId, now),
  };
}

export async function listEstimateImports(
  userId: string,
  limit = 10,
  now: Date = new Date(),
): Promise<EstimateImportNote[]> {
  const cutoff = new Date(
    now.getTime() - ESTIMATE_IMPORT_RETENTION_DAYS * DAY_MS,
  );
  const rows = await db
    .select({
      id: estimateImportJob.id,
      title: estimateImportJob.title,
      fileName: estimateImportJob.fileName,
      format: estimateImportJob.format,
      totalRows: estimateImportJob.totalRows,
      createdAt: estimateImportJob.createdAt,
    })
    .from(estimateImportJob)
    .where(
      and(
        eq(estimateImportJob.userId, userId),
        gte(estimateImportJob.createdAt, cutoff),
      ),
    )
    .orderBy(desc(estimateImportJob.createdAt), desc(estimateImportJob.id))
    .limit(limit);

  return rows.map((row) => ({
    ...row,
    format: row.format === "xlsx" ? "xlsx" : "csv",
  }));
}

/** Drafts are the only documents an import may append to. */
export async function listImportTargetEstimates(
  userId: string,
): Promise<Array<{ id: string; title: string }>> {
  return db
    .select({ id: estimate.id, title: estimate.title })
    .from(estimate)
    .where(and(eq(estimate.userId, userId), eq(estimate.status, "draft")))
    .orderBy(desc(estimate.updatedAt), desc(estimate.id))
    .limit(MAX_DRAFTS);
}

type ProviderRecording = {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  status: "ok" | "error";
  error?: string;
};

/**
 * Read an upload into a reviewable job. The source bytes never leave this
 * request: the job stores the parsed rows, not the document. The provider is
 * given the header labels only; if it fails, the deterministic labels remain
 * and the import is still usable without charging the AI limit.
 */
export async function createEstimateImportJob(
  userId: string,
  input: { fileName: string; mimeType: string; bytes: Uint8Array },
  deps: EstimateImportDeps = {},
): Promise<CreateEstimateImportResult> {
  const now = deps.now ?? new Date();
  const quota = await getEstimateImportQuota(userId, now);
  const check = checkEstimateImportFile({
    name: input.fileName,
    bytes: input.bytes,
  });

  if (!check.ok) {
    return { ok: false, reason: "file", error: check.error, quota };
  }

  if (quota.remaining <= 0) {
    return {
      ok: false,
      reason: "quota",
      error:
        "Лимит ИИ-импортов на этот месяц исчерпан. Строки можно перенести вручную в редакторе сметы.",
      quota,
    };
  }

  let rawRows: string[][];

  try {
    rawRows = await readRawRows(check.value, input.bytes);
  } catch {
    return {
      ok: false,
      reason: "parse",
      error:
        check.value === "xlsx"
          ? "Не удалось прочитать книгу Excel. Сохраните её как .xlsx и повторите."
          : "Не удалось прочитать CSV-файл.",
      quota,
    };
  }

  const header = detectEstimateHeader(rawRows);

  if (header.index < 0) {
    return {
      ok: false,
      reason: "header",
      error:
        "Не нашли строку заголовков. Нужны колонки «Наименование», «Единица», «Количество» и «Цена».",
      quota,
    };
  }

  const provider = deps.provider ?? aiProviderFromEnv();
  const startedAt = Date.now();
  let columns = header.columns;
  let note: string | null = null;
  let recording: ProviderRecording | null = null;
  let usedProvider = false;
  let usage = { inputTokens: 0, outputTokens: 0 };
  let callOk = false;

  if (provider.parseEstimateFile) {
    try {
      const response = await provider.parseEstimateFile({
        format: check.value,
        headers: header.headers,
      });

      if (response.supported === false) {
        note = response.reason;
      } else {
        const parsed = parseEstimateFileResponse(response);

        columns = mergeEstimateColumns(
          sanitizeEstimateColumns(parsed.columns, header.headers.length),
          header.columns,
        );
        usage = parsed.usage;
        usedProvider = true;
        callOk = true;
        recording = {
          provider: provider.id,
          model: provider.model,
          inputTokens: parsed.usage.inputTokens,
          outputTokens: parsed.usage.outputTokens,
          durationMs: Date.now() - startedAt,
          status: "ok",
        };
      }
    } catch (error) {
      note =
        "ИИ не смог разметить колонки — использована эвристика по заголовкам.";
      recording = {
        provider: provider.id,
        model: provider.model,
        inputTokens: 0,
        outputTokens: 0,
        durationMs: Date.now() - startedAt,
        status: "error",
        error: shortError(error),
      };

      await recordAiCall({
        userId,
        kind: "estimate_import",
        provider: recording.provider,
        model: recording.model,
        status: "error",
        charged: false,
        inputTokens: 0,
        outputTokens: 0,
        costMicros: 0,
        durationMs: recording.durationMs,
        error: recording.error,
      });
      recording = null;
    }
  }

  if (!estimateColumnsAreUsable(columns)) {
    if (recording) {
      await recordAiCall({
        userId,
        kind: "estimate_import",
        provider: recording.provider,
        model: recording.model,
        status: "ok",
        charged: false,
        inputTokens: recording.inputTokens,
        outputTokens: recording.outputTokens,
        costMicros: aiCostMicros(usage, aiConfig()),
        durationMs: recording.durationMs,
      });
    }

    return {
      ok: false,
      reason: "header",
      error:
        "Не удалось найти колонки названия, количества и цены. Оставьте заголовки «Наименование», «Единица», «Количество», «Цена» и повторите.",
      quota: await getEstimateImportQuota(userId, now),
    };
  }

  const parsed = draftsFromEstimateSheet(rawRows, header.index, columns);

  if (parsed.truncated) {
    note = [
      note,
      `Взяты первые ${ESTIMATE_IMPORT_MAX_ROWS} строк: остальные пропущены, чтобы предпросмотр остался читаемым.`,
    ]
      .filter((part): part is string => Boolean(part))
      .join(" ");
  }

  if (parsed.drafts.length === 0) {
    if (recording) {
      await recordAiCall({
        userId,
        kind: "estimate_import",
        provider: recording.provider,
        model: recording.model,
        status: "ok",
        charged: false,
        inputTokens: recording.inputTokens,
        outputTokens: recording.outputTokens,
        costMicros: aiCostMicros(usage, aiConfig()),
        durationMs: recording.durationMs,
      });
    }

    return {
      ok: false,
      reason: "empty",
      error:
        "В файле не нашлось строк с названием, количеством и ценой. Проверьте заголовки и заполнение.",
      quota: await getEstimateImportQuota(userId, now),
    };
  }

  const existing = await listExistingItems(userId);
  const rows = buildEstimateImportRows(parsed.drafts, existing);
  const counts = estimateImportCounts(rows);
  const charged = callOk && rows.some((row) => row.status !== "error");

  if (recording) {
    await recordAiCall({
      userId,
      kind: "estimate_import",
      provider: recording.provider,
      model: recording.model,
      status: "ok",
      charged,
      inputTokens: recording.inputTokens,
      outputTokens: recording.outputTokens,
      costMicros: aiCostMicros(usage, aiConfig()),
      durationMs: recording.durationMs,
    });
  }

  const jobId = randomUUID();
  const fileName = safeFileName(input.fileName);
  const title = estimateImportTitleFromFileName(fileName);

  await pruneEstimateImports(now);

  const values = rows.map((row, index) => rowValues(jobId, row, index));

  db.transaction((tx) => {
    tx.insert(estimateImportJob)
      .values({
        id: jobId,
        userId,
        fileName,
        format: check.value,
        mimeType: input.mimeType || "application/octet-stream",
        sizeBytes: input.bytes.byteLength,
        title,
        headerRow: header.index,
        headers: JSON.stringify(header.headers),
        columns: JSON.stringify(columns),
        note,
        ...countsValues(counts),
        provider: usedProvider ? provider.id : null,
        model: usedProvider ? provider.model : null,
      })
      .run();

    for (let start = 0; start < values.length; start += INSERT_CHUNK) {
      tx.insert(estimateImportRow)
        .values(values.slice(start, start + INSERT_CHUNK))
        .run();
    }
  });

  return {
    ok: true,
    jobId,
    counts,
    note,
    quota: await getEstimateImportQuota(userId, now),
  };
}

export type SaveEstimateImportRowsResult =
  | { ok: true; rows: EstimateImportRowView[]; quota: EstimateImportQuota }
  | { ok: false; reason: "not_found" };

/** Persist manual edits without writing anything to the catalogue. */
export async function saveEstimateImportRows(
  userId: string,
  jobId: string,
  edits: readonly EstimateImportDraft[],
  now: Date = new Date(),
): Promise<SaveEstimateImportRowsResult> {
  const job = await findJob(userId, jobId);

  if (!job) return { ok: false, reason: "not_found" };

  const existing = await listExistingItems(userId);
  const rows = viewsFromResults(
    buildEstimateImportRows(edits.slice(0, ESTIMATE_IMPORT_MAX_ROWS), existing),
  );

  await persistRows(jobId, rows);

  return {
    ok: true,
    rows,
    quota: await getEstimateImportQuota(userId, now),
  };
}

type CatalogueEntry = {
  id: string;
  kind: PriceItemKind;
  normalizedName: string;
  unit: string;
  category: string;
  costMinor: number;
};

class ImportTargetError extends Error {
  constructor(
    readonly reason: "not_found" | "not_draft",
    message: string,
  ) {
    super(message);
    this.name = "ImportTargetError";
  }
}

function catalogueKey(kind: string, normalizedName: string, unit: string) {
  return estimateImportKey(kind, normalizedName, unit);
}

function writePriceItems(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
  rows: readonly EstimateImportRowView[],
  policy: "skip" | "update",
): {
  catalogue: Map<string, CatalogueEntry>;
  priceIdByRow: Map<number, string>;
  written: number;
  updated: number;
  skipped: number;
} {
  const catalogue = new Map<string, CatalogueEntry>();

  for (const item of tx
    .select()
    .from(priceItem)
    .where(eq(priceItem.userId, userId))
    .all()) {
    const kind: PriceItemKind = item.kind === "material" ? "material" : "work";

    catalogue.set(catalogueKey(kind, item.normalizedName, item.unit), {
      id: item.id,
      kind,
      normalizedName: item.normalizedName,
      unit: item.unit,
      category: item.category,
      costMinor: item.costMinor,
    });
  }

  const priceIdByRow = new Map<number, string>();
  let written = 0;
  let updated = 0;
  let skipped = 0;
  const now = new Date();

  for (const row of rows) {
    if (!row.accepted || row.status === "error") continue;

    const kind: PriceItemKind = row.kind === "material" ? "material" : "work";
    const normalizedName = normalizePriceItemName(row.name);
    const key = catalogueKey(kind, normalizedName, row.unit);
    const existing = catalogue.get(key);

    if (existing) {
      if (policy === "update") {
        const category =
          row.section === ESTIMATE_IMPORT_DEFAULT_SECTION
            ? existing.category
            : row.section;

        tx.update(priceItem)
          .set({
            priceMinor: row.priceMinor ?? 0,
            category,
            updatedAt: now,
          })
          .where(eq(priceItem.id, existing.id))
          .run();
        updated += 1;
      } else {
        skipped += 1;
      }

      priceIdByRow.set(row.rowNumber, existing.id);
      continue;
    }

    const id = randomUUID();
    const category =
      row.section === ESTIMATE_IMPORT_DEFAULT_SECTION ? "" : row.section;

    tx.insert(priceItem)
      .values({
        id,
        userId,
        kind,
        name: row.name,
        normalizedName,
        unit: row.unit,
        priceMinor: row.priceMinor ?? 0,
        costMinor: 0,
        category,
      })
      .run();

    catalogue.set(key, {
      id,
      kind,
      normalizedName,
      unit: row.unit,
      category,
      costMinor: 0,
    });
    priceIdByRow.set(row.rowNumber, id);
    written += 1;
  }

  return { catalogue, priceIdByRow, written, updated, skipped };
}

function existingPriceIdForRow(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
  row: EstimateImportRowView,
): string | null {
  const kind: PriceItemKind = row.kind === "material" ? "material" : "work";
  const [item] = tx
    .select({ id: priceItem.id })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.userId, userId),
        eq(priceItem.kind, kind),
        eq(priceItem.normalizedName, normalizePriceItemName(row.name)),
        eq(priceItem.unit, row.unit),
      ),
    )
    .limit(1)
    .all();

  return item?.id ?? null;
}

function writeEstimateLines(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
  estimateId: string | null,
  title: string,
  rows: readonly EstimateImportRowView[],
  priceIdByRow: Map<number, string>,
  estimateLimit: number | null,
): { estimateId: string; lineCount: number } {
  let targetId = estimateId;

  if (targetId === null) {
    assertEstimateCreationAllowedInTransaction(tx, userId, estimateLimit);
    targetId = randomUUID();
    tx.insert(estimate)
      .values({
        id: targetId,
        userId,
        title,
        createdByUserId: creatorForWorkspace(userId),
      })
      .run();
  } else {
    const [row] = tx
      .select({ status: estimate.status })
      .from(estimate)
      .where(and(eq(estimate.id, targetId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!row) {
      throw new ImportTargetError("not_found", "Смета не найдена.");
    }

    if (row.status !== "draft") {
      throw new ImportTargetError(
        "not_draft",
        "Добавлять строки можно только в черновик. Скопируйте смету или создайте новую.",
      );
    }
  }

  const sections = tx
    .select()
    .from(estimateSection)
    .where(eq(estimateSection.estimateId, targetId))
    .orderBy(asc(estimateSection.position), asc(estimateSection.id))
    .all();
  const sectionByTitle = new Map(
    sections.map((section) => [section.title, section]),
  );
  let nextSectionPosition =
    sections.reduce((max, section) => Math.max(max, section.position), -1) + 1;
  const sectionIds = sections.map((section) => section.id);
  const nextItemPosition = new Map<string, number>();

  if (sectionIds.length > 0) {
    for (const item of tx
      .select({
        sectionId: estimateItem.sectionId,
        position: estimateItem.position,
      })
      .from(estimateItem)
      .where(inArray(estimateItem.sectionId, sectionIds))
      .all()) {
      nextItemPosition.set(
        item.sectionId,
        Math.max(nextItemPosition.get(item.sectionId) ?? -1, item.position),
      );
    }

    for (const [sectionId, position] of nextItemPosition) {
      nextItemPosition.set(sectionId, position + 1);
    }
  }

  const grouped = new Map<string, EstimateImportRowView[]>();

  for (const row of rows) {
    if (!row.accepted || row.status === "error") continue;

    const section = cleanEstimateImportText(
      row.section || ESTIMATE_IMPORT_DEFAULT_SECTION,
      ESTIMATE_IMPORT_SECTION_MAX,
    );
    const list = grouped.get(section) ?? [];

    list.push(row);
    grouped.set(section, list);
  }

  let lineCount = 0;

  for (const [sectionTitle, items] of grouped) {
    let section = sectionByTitle.get(sectionTitle);

    if (!section) {
      section = {
        id: randomUUID(),
        estimateId: targetId,
        title: sectionTitle,
        position: nextSectionPosition,
      };
      nextSectionPosition += 1;
      tx.insert(estimateSection)
        .values({
          id: section.id,
          estimateId: targetId,
          title: section.title,
          position: section.position,
        })
        .run();
      sectionByTitle.set(sectionTitle, section);
      nextItemPosition.set(section.id, 0);
    }

    let position = nextItemPosition.get(section.id) ?? 0;

    for (const row of items) {
      const priceId = priceIdByRow.get(row.rowNumber) ?? null;
      const kind: PriceItemKind = row.kind === "material" ? "material" : "work";

      tx.insert(estimateItem)
        .values({
          id: randomUUID(),
          sectionId: section.id,
          name: row.name,
          unit: row.unit,
          quantityMilli: row.quantityMilli ?? 0,
          unitPriceMinor: row.priceMinor ?? 0,
          priceItemId: priceId,
          kind,
          materialPriceItemId: kind === "material" ? priceId : null,
          costPriceMinor: 0,
          clientVisible: true,
          position,
        })
        .run();
      position += 1;
      lineCount += 1;
    }

    nextItemPosition.set(section.id, position);
  }

  tx.update(estimate)
    .set({ updatedAt: new Date() })
    .where(eq(estimate.id, targetId))
    .run();

  return { estimateId: targetId, lineCount };
}

/**
 * Write the reviewed rows into the chosen destinations in one transaction.
 * A row with an error is never written; an accepted row with an error blocks
 * the whole confirmation so nothing is silently skipped. Duplicates in the
 * catalogue require an explicit skip/update choice when the price list is a
 * target, exactly like the price import.
 */
export async function confirmEstimateImport(
  userId: string,
  jobId: string,
  input: EstimateImportTargetInput,
  now: Date = new Date(),
): Promise<EstimateImportConfirmResult> {
  const job = await findJob(userId, jobId, now);

  if (!job) {
    return {
      ok: false,
      reason: "not_found",
      message: "Импорт не найден.",
      quota: await getEstimateImportQuota(userId, now),
    };
  }

  const existing = await listExistingItems(userId);
  const built = buildEstimateImportRows(
    input.rows.slice(0, ESTIMATE_IMPORT_MAX_ROWS),
    existing,
  );
  const rows = viewsFromResults(built);
  const persist = () => persistRows(jobId, rows);
  const accepted = rows.filter((row) => row.accepted && row.status !== "error");

  if (!input.targetEstimate && !input.targetPriceList) {
    await persist();

    return {
      ok: false,
      reason: "target",
      message:
        "Выберите, куда перенести строки: в смету, в прайс или в оба места.",
      rows,
      quota: await getEstimateImportQuota(userId, now),
    };
  }

  if (rows.some((row) => row.accepted && row.status === "error")) {
    await persist();

    return {
      ok: false,
      reason: "invalid",
      message:
        "Исправьте строки с ошибками или снимите с них галочку — так мусор не попадёт в документ.",
      rows,
      quota: await getEstimateImportQuota(userId, now),
    };
  }

  if (accepted.length === 0) {
    await persist();

    return {
      ok: false,
      reason: "empty",
      message: "Отметьте хотя бы одну строку для переноса.",
      rows,
      quota: await getEstimateImportQuota(userId, now),
    };
  }

  if (
    input.targetPriceList &&
    input.duplicatePolicy === null &&
    accepted.some((row) => row.existingPriceItemId !== null)
  ) {
    await persist();

    return {
      ok: false,
      reason: "policy_required",
      message:
        "В прайсе уже есть такие позиции. Выберите «Пропустить дубликаты» или «Обновить цены».",
      rows,
      quota: await getEstimateImportQuota(userId, now),
    };
  }

  const title =
    cleanEstimateImportText(input.title, ESTIMATE_IMPORT_TITLE_MAX) ||
    job.title;
  const existingEstimateId =
    input.targetEstimate && input.existingEstimateId
      ? input.existingEstimateId
      : null;
  const entitlements = await getEntitlements(userId, now);
  let result: {
    estimateId: string | null;
    lineCount: number;
    written: number;
    updated: number;
    skipped: number;
  };

  try {
    result = db.transaction((tx) => {
      let priceIdByRow = new Map<number, string>();
      let written = 0;
      let updated = 0;
      let skipped = 0;

      if (input.targetPriceList) {
        const priceResult = writePriceItems(
          tx,
          userId,
          accepted,
          input.duplicatePolicy ?? "skip",
        );

        priceIdByRow = priceResult.priceIdByRow;
        written = priceResult.written;
        updated = priceResult.updated;
        skipped = priceResult.skipped;
      } else {
        for (const row of accepted) {
          const priceId = existingPriceIdForRow(tx, userId, row);

          if (priceId) priceIdByRow.set(row.rowNumber, priceId);
        }
      }

      let estimateId: string | null = null;
      let lineCount = 0;

      if (input.targetEstimate) {
        const writtenEstimate = writeEstimateLines(
          tx,
          userId,
          existingEstimateId,
          title,
          accepted,
          priceIdByRow,
          entitlements.limits.estimates,
        );

        estimateId = writtenEstimate.estimateId;
        lineCount = writtenEstimate.lineCount;
      }

      return {
        estimateId,
        lineCount,
        written,
        updated,
        skipped,
      };
    });
  } catch (error) {
    if (error instanceof EstimateLimitError) {
      await persist();

      return {
        ok: false,
        reason: "limit",
        message: "На бесплатном тарифе можно создать до трёх смет.",
        rows,
        access: error.access,
        quota: await getEstimateImportQuota(userId, now),
      };
    }

    if (error instanceof ImportTargetError) {
      await persist();

      return {
        ok: false,
        reason: error.reason,
        message: error.message,
        rows,
        quota: await getEstimateImportQuota(userId, now),
      };
    }

    throw error;
  }

  await db
    .delete(estimateImportJob)
    .where(
      and(
        eq(estimateImportJob.id, jobId),
        eq(estimateImportJob.userId, userId),
      ),
    )
    .run();

  return {
    ok: true,
    estimateId: result.estimateId,
    lineCount: result.lineCount,
    writtenPriceItems: result.written,
    updatedPriceItems: result.updated,
    skippedPriceItems: result.skipped,
  };
}

/** Cancelling deletes the preview and writes nothing to the catalogue. */
export async function cancelEstimateImport(
  userId: string,
  jobId: string,
): Promise<boolean> {
  const result = await db
    .delete(estimateImportJob)
    .where(
      and(
        eq(estimateImportJob.id, jobId),
        eq(estimateImportJob.userId, userId),
      ),
    )
    .run();

  return result.changes > 0;
}
