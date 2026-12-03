/**
 * The rules of an old-estimate import: what a file may be, how its columns are
 * found, and how a spreadsheet row becomes a preview line.
 *
 * The module is deliberately pure and honest about its inputs. Only CSV and
 * .xlsx are read; PDF and photos are refused with a sentence instead of a fake
 * OCR pass. A header row is found by its labels, not by position, because an
 * estimate exported from Excel moves columns around. The AI provider only
 * helps to label the columns of that one row — it never sees the document
 * rows, prices or a client's details — while every number below is read from
 * the user's own file.
 */
import type { ParseResult } from "../estimates/inputs";
import { lineTotalMinor } from "../estimates/totals";
import { cleanImportMoney } from "../price-list/import-rows";
import { isZipArchive } from "../price-list/import-file";
import {
  isPriceItemKind,
  normalizePriceItemName,
  type PriceItemKind,
} from "../price-list/price-items";
import { parseRubMinor } from "../utils/money";
import { parseQuantityMilli } from "../utils/quantity";

export const ESTIMATE_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** One reviewed old estimate; a bigger document is split by the user. */
export const ESTIMATE_IMPORT_MAX_ROWS = 500;
/** Uploaded rows are user data and are deleted after this many days. */
export const ESTIMATE_IMPORT_RETENTION_DAYS = 30;

export const ESTIMATE_IMPORT_TITLE_MAX = 200;
export const ESTIMATE_IMPORT_NAME_MAX = 500;
export const ESTIMATE_IMPORT_UNIT_MAX = 50;
export const ESTIMATE_IMPORT_SECTION_MAX = 200;
export const ESTIMATE_IMPORT_DEFAULT_SECTION = "Импорт старой сметы";

export const ESTIMATE_IMPORT_FILE_HELP =
  "CSV или Excel (.xlsx) до 5 МБ. Старый .xls, PDF и фото пока не распознаются — сохраните таблицу как .xlsx или CSV. Мы не имитируем компьютерное зрение.";

export type EstimateImportFormat = "csv" | "xlsx";
export type EstimateImportKind = PriceItemKind;
export type EstimateImportStatus = "ok" | "duplicate" | "error";

export const ESTIMATE_IMPORT_COLUMNS = [
  "name",
  "unit",
  "quantity",
  "price",
  "section",
  "kind",
] as const;

export type EstimateImportColumn = (typeof ESTIMATE_IMPORT_COLUMNS)[number];
export type EstimateImportColumns = Record<EstimateImportColumn, number | null>;

export type EstimateImportSheet = {
  /** All rows including the header row; the header index is separate. */
  rows: string[][];
};

export type EstimateImportHeader = {
  index: number;
  headers: string[];
  columns: EstimateImportColumns;
};

export type EstimateImportDraft = {
  rowNumber: number;
  kind: EstimateImportKind;
  name: string;
  unit: string;
  quantity: string;
  price: string;
  section: string;
  accepted?: boolean;
};

export type EstimateImportRowResult = {
  rowNumber: number;
  kind: EstimateImportKind;
  name: string;
  unit: string;
  quantity: string;
  price: string;
  section: string;
  accepted: boolean;
  status: EstimateImportStatus;
  error: string | null;
  existingPriceItemId: string | null;
  duplicateOfRow: number | null;
  quantityMilli: number | null;
  priceMinor: number | null;
  totalMinor: number | null;
};

export type ExistingEstimateImportItem = {
  id: string;
  kind: string;
  normalizedName: string;
  unit: string;
};

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");

  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

/**
 * The bytes and the extension decide; a browser's MIME type is only a hint.
 * Every unsupported format gets the sentence its owner can act on.
 */
export function checkEstimateImportFile(input: {
  name: string;
  bytes: Uint8Array;
}): ParseResult<EstimateImportFormat> {
  const extension = extensionOf(input.name);

  if (input.bytes.length === 0) {
    return { ok: false, error: "Файл пуст." };
  }

  if (input.bytes.length > ESTIMATE_IMPORT_MAX_BYTES) {
    return { ok: false, error: "Файл больше 5 МБ." };
  }

  if (extension === "xls") {
    return {
      ok: false,
      error:
        "Старый формат .xls не читается. Сохраните файл как .xlsx или CSV.",
    };
  }

  if (extension === "pdf") {
    return {
      ok: false,
      error:
        "PDF пока не распознаётся. Сохраните таблицу как .xlsx или CSV — мы не имитируем распознавание.",
    };
  }

  if (
    [
      "jpg",
      "jpeg",
      "png",
      "webp",
      "heic",
      "gif",
      "bmp",
      "tif",
      "tiff",
    ].includes(extension)
  ) {
    return {
      ok: false,
      error:
        "Фото пока не распознаётся. Сохраните таблицу как .xlsx или CSV — мы не имитируем распознавание.",
    };
  }

  if (extension === "xlsx") {
    if (!isZipArchive(input.bytes)) {
      return {
        ok: false,
        error: "Файл не похож на книгу Excel: ожидается .xlsx.",
      };
    }

    return { ok: true, value: "xlsx" };
  }

  if (extension === "csv") {
    if (isZipArchive(input.bytes)) {
      return {
        ok: false,
        error: "Файл похож на Excel, а не на CSV. Сохраните его как .xlsx.",
      };
    }

    return { ok: true, value: "csv" };
  }

  return {
    ok: false,
    error:
      "Поддерживаются CSV и Excel (.xlsx). Старый .xls, PDF и фото пока не распознаются.",
  };
}

function fold(value: string): string {
  return value
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const HEADER_HINTS: Record<EstimateImportColumn, readonly string[]> = {
  name: ["наимен", "назван", "позиц", "описан", "name", "title", "item"],
  unit: ["единиц", "ед изм", "ед", "изм", "unit", "uom"],
  quantity: [
    "количеств",
    "кол во",
    "кол-во",
    "объем",
    "объём",
    "об ём",
    "qty",
    "quantity",
  ],
  price: [
    "цена",
    "расцен",
    "unit price",
    "price",
    "стоимость за ед",
    "стоим ед",
  ],
  section: [
    "раздел",
    "глава",
    "этап",
    "участок",
    "категор",
    "section",
    "group",
  ],
  kind: ["вид", "тип", "kind", "type"],
};

export function emptyEstimateImportColumns(): EstimateImportColumns {
  return {
    name: null,
    unit: null,
    quantity: null,
    price: null,
    section: null,
    kind: null,
  };
}

/**
 * A stable guess from the header labels. Each column is used at most once, so
 * «Сумма» cannot become the price by accident. Kind and section are claimed
 * before name because «Вид работ» is a section, not a position name.
 */
export function guessEstimateColumns(
  headers: readonly string[],
): EstimateImportColumns {
  const mapping = emptyEstimateImportColumns();
  const used = new Set<number>();
  const normalized = headers.map(fold);

  for (const field of [
    "quantity",
    "price",
    "unit",
    "kind",
    "section",
    "name",
  ] as const) {
    for (let index = 0; index < normalized.length; index += 1) {
      if (used.has(index)) continue;

      const header = normalized[index] ?? "";

      if (HEADER_HINTS[field].some((hint) => header.includes(hint))) {
        mapping[field] = index;
        used.add(index);
        break;
      }
    }
  }

  return mapping;
}

export function sanitizeEstimateColumns(
  value: Partial<Record<EstimateImportColumn, number | null>> | null,
  columnCount: number,
): EstimateImportColumns {
  const mapping = emptyEstimateImportColumns();

  if (!value) return mapping;

  for (const field of ESTIMATE_IMPORT_COLUMNS) {
    const index = value[field];

    if (
      typeof index === "number" &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < columnCount
    ) {
      mapping[field] = index;
    }
  }

  return mapping;
}

/** Fill an AI answer's gaps from the deterministic labels, never the reverse. */
export function mergeEstimateColumns(
  primary: EstimateImportColumns,
  fallback: EstimateImportColumns,
): EstimateImportColumns {
  const merged = emptyEstimateImportColumns();

  for (const field of ESTIMATE_IMPORT_COLUMNS) {
    merged[field] = primary[field] ?? fallback[field] ?? null;
  }

  return merged;
}

/** A line needs a name, a quantity and a price; the unit can be fixed later. */
export function estimateColumnsAreUsable(
  columns: EstimateImportColumns,
): boolean {
  return (
    columns.name !== null && columns.quantity !== null && columns.price !== null
  );
}

function trimmedHeaders(cells: readonly string[]): string[] {
  const headers = cells.map((cell) => cell.trim());

  while (headers.length > 0 && headers[headers.length - 1] === "") {
    headers.pop();
  }

  return headers;
}

function headerScore(cells: readonly string[]): number {
  const columns = guessEstimateColumns(cells);
  let score = 0;

  if (columns.name !== null) score += 4;
  if (columns.quantity !== null) score += 3;
  if (columns.price !== null) score += 3;
  if (columns.unit !== null) score += 2;
  if (columns.section !== null) score += 1;
  if (columns.kind !== null) score += 1;

  return score;
}

/**
 * Find the header row among the first rows. Old estimates often carry a title
 * above the table, so row 1 is not assumed. A row without any known label is
 * data, never a header: the provider then never receives it.
 */
export function detectEstimateHeader(
  rows: readonly (readonly string[])[],
): EstimateImportHeader {
  let best: { index: number; headers: string[]; score: number } | null = null;
  const limit = Math.min(rows.length, 15);

  for (let index = 0; index < limit; index += 1) {
    const cells = rows[index] ?? [];
    const nonEmpty = cells.filter((cell) => cell.trim().length > 0).length;

    if (nonEmpty < 2) continue;

    const score = headerScore(cells);

    if (score === 0) continue;

    if (!best || score > best.score) {
      best = { index, headers: trimmedHeaders(cells), score };
    }
  }

  if (!best) {
    return { index: -1, headers: [], columns: emptyEstimateImportColumns() };
  }

  return {
    index: best.index,
    headers: best.headers,
    columns: guessEstimateColumns(best.headers),
  };
}

const SUMMARY_ROW = /^(итого|всего|итог|total|ндс|скидка|наценка)(?:\s|:|$)/iu;
const SECTION_ROW = /^(раздел|глава|этап|участок)\s*[:.-]?\s*(.+)$/iu;

const MATERIAL_WORDS = [
  "плитк",
  "керамогранит",
  "обои",
  "краск",
  "грунт",
  "плинтус",
  "ламинат",
  "линолеум",
  "кабел",
  "провод",
  "труб",
  "гипсокартон",
  "профил",
  "саморез",
  "дюпел",
  "клей",
  "цемент",
  "песок",
  "штукатур",
  "шпакл",
  "герметик",
  "пен",
  "утеплител",
  "крепеж",
  "крепёж",
  "смес",
  "эмаль",
  "лак",
];

const WORK_ACTION =
  /(укладк|монтаж|демонтаж|покрас|поклей|установ|устройств|сборк|разборк|сняти|подготовк|выравнива|грунтова|шпакл|штукатурк\s+(?:стен|потолк|откос)|штукатурить|заливк|стяжк)/iu;

/** An explicit kind column wins; otherwise a verb marks work and a noun material. */
export function detectEstimateKind(
  name: string,
  kindCell = "",
): EstimateImportKind {
  const explicit = fold(kindCell);

  if (explicit.includes("материал")) return "material";
  if (explicit.includes("работ")) return "work";

  const folded = fold(name);

  if (WORK_ACTION.test(folded)) return "work";
  if (MATERIAL_WORDS.some((word) => folded.includes(word))) return "material";

  return "work";
}

/** Canonical spellings for the units people actually type in old estimates. */
export function normalizeEstimateUnit(value: string): string {
  const original = value.trim().replace(/\s+/g, " ");
  const unit = fold(original).replace(/\./g, "");

  if (
    ["м2", "м²", "кв м", "квм", "квадратный метр", "кв метр"].includes(unit)
  ) {
    return "м²";
  }

  if (["м3", "м³", "куб м", "кубм", "кубический метр"].includes(unit)) {
    return "м³";
  }

  if (["м п", "мп", "п м", "пм", "погонный метр"].includes(unit)) {
    return "м.п.";
  }

  if (["шт", "штука", "штук", "штуки"].includes(unit)) return "шт.";
  if (["компл", "комплект", "комплекты"].includes(unit)) return "компл.";
  if (["кг", "килограмм", "килограммы"].includes(unit)) return "кг";
  if (["ч", "час", "часы"].includes(unit)) return "час";

  return original;
}

export function cleanEstimateImportText(value: string, max: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * Read the data rows after the header. A section row carries a label and no
 * money; a summary row is skipped; a half-filled row stays in the preview with
 * an error instead of disappearing silently.
 */
export function draftsFromEstimateSheet(
  rows: readonly (readonly string[])[],
  headerIndex: number,
  columns: EstimateImportColumns,
): { drafts: EstimateImportDraft[]; truncated: boolean } {
  const drafts: EstimateImportDraft[] = [];
  let currentSection = "";
  let truncated = false;

  const cell = (
    row: readonly string[],
    field: EstimateImportColumn,
  ): string => {
    const index = columns[field];

    return index === null ? "" : (row[index] ?? "").trim();
  };

  for (let index = headerIndex + 1; index < rows.length; index += 1) {
    const row = rows[index] ?? [];

    if (row.every((value) => value.trim().length === 0)) continue;

    const sectionCell = cleanEstimateImportText(
      cell(row, "section"),
      ESTIMATE_IMPORT_SECTION_MAX,
    );
    let name = cleanEstimateImportText(
      cell(row, "name"),
      ESTIMATE_IMPORT_NAME_MAX,
    );
    const quantity = cell(row, "quantity");
    const price = cell(row, "price");
    const kindCell = cell(row, "kind");

    if (name.length === 0 && sectionCell.length > 0) {
      currentSection = sectionCell;
      continue;
    }

    if (name.length === 0 && sectionCell.length === 0) {
      if (quantity.length === 0 && price.length === 0) continue;

      // A price with no position name is a broken line, not a section: keep
      // it visible so the user can fix or drop it.
      drafts.push({
        rowNumber: index + 1,
        kind: "work",
        name: "",
        unit: "",
        quantity,
        price,
        section: currentSection,
      });
      continue;
    }

    const sectionMatch = SECTION_ROW.exec(name);

    if (sectionMatch && quantity.length === 0 && price.length === 0) {
      currentSection = cleanEstimateImportText(
        sectionMatch[2] ?? sectionMatch[1] ?? "",
        ESTIMATE_IMPORT_SECTION_MAX,
      );
      continue;
    }

    if (SUMMARY_ROW.test(name)) continue;

    if (drafts.length >= ESTIMATE_IMPORT_MAX_ROWS) {
      truncated = true;
      break;
    }

    drafts.push({
      rowNumber: index + 1,
      kind: detectEstimateKind(name, kindCell),
      name,
      unit: cell(row, "unit"),
      quantity,
      price,
      section: sectionCell || currentSection,
    });
  }

  return { drafts, truncated };
}

/** The key the catalogue's unique index uses, so duplicates are comparable. */
export function estimateImportKey(
  kind: string,
  normalizedName: string,
  unit: string,
): string {
  return kind + "\u0000" + normalizedName + "\u0000" + unit;
}

export function estimateImportTitleFromFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const withoutExtension = base.replace(/\.[^.]+$/u, "");
  const cleaned = cleanEstimateImportText(
    withoutExtension,
    ESTIMATE_IMPORT_TITLE_MAX,
  );

  return cleaned.length > 0 ? cleaned : "Импорт старой сметы";
}

function errorRow(
  draft: EstimateImportDraft,
  name: string,
  unit: string,
  error: string,
): EstimateImportRowResult {
  return {
    rowNumber: draft.rowNumber,
    kind: draft.kind,
    name,
    unit,
    quantity: draft.quantity,
    price: draft.price,
    section: draft.section,
    accepted: draft.accepted ?? false,
    status: "error",
    error,
    existingPriceItemId: null,
    duplicateOfRow: null,
    quantityMilli: null,
    priceMinor: null,
    totalMinor: null,
  };
}

/**
 * Validate every row through the same quantity and money parsers the editor
 * uses. An invalid row keeps its original text and gets one plain sentence, so
 * the preview can point at it instead of writing a zero or a rounded number.
 */
export function buildEstimateImportRows(
  drafts: readonly EstimateImportDraft[],
  existing: readonly ExistingEstimateImportItem[],
): EstimateImportRowResult[] {
  const existingByKey = new Map<string, string>();
  const firstRowByKey = new Map<string, number>();

  for (const item of existing) {
    if (!isPriceItemKind(item.kind)) continue;

    existingByKey.set(
      estimateImportKey(item.kind, item.normalizedName, item.unit),
      item.id,
    );
  }

  return drafts.map((draft) => {
    const kind: EstimateImportKind =
      draft.kind === "material" ? "material" : "work";
    const name = cleanEstimateImportText(draft.name, ESTIMATE_IMPORT_NAME_MAX);
    const unit = cleanEstimateImportText(
      normalizeEstimateUnit(draft.unit),
      ESTIMATE_IMPORT_UNIT_MAX,
    );

    if (name.length === 0) {
      return errorRow(draft, name, unit, "Укажите название позиции.");
    }

    if (unit.length === 0) {
      return errorRow(draft, name, unit, "Укажите единицу измерения.");
    }

    const quantityText = draft.quantity.replace(/\s+/gu, "");
    const quantityMilli =
      quantityText.length === 0 ? null : parseQuantityMilli(quantityText);

    if (quantityText.length === 0) {
      return errorRow(draft, name, unit, "Укажите количество.");
    }

    if (quantityMilli === null) {
      return errorRow(
        draft,
        name,
        unit,
        "Количество — число до трёх знаков после запятой, без минуса.",
      );
    }

    if (quantityMilli === 0) {
      return errorRow(draft, name, unit, "Количество должно быть больше нуля.");
    }

    const priceText = cleanImportMoney(draft.price).replace(/\s+/gu, "");
    const priceMinor = priceText.length === 0 ? null : parseRubMinor(priceText);

    if (priceText.length === 0) {
      return errorRow(draft, name, unit, "Укажите цену.");
    }

    if (priceMinor === null) {
      return errorRow(
        draft,
        name,
        unit,
        "Цена — число в рублях до двух знаков после запятой.",
      );
    }

    let totalMinor: number;

    try {
      totalMinor = lineTotalMinor(quantityMilli, priceMinor);
    } catch {
      return errorRow(
        draft,
        name,
        unit,
        "Слишком большое количество или цена. Уменьшите значение.",
      );
    }

    const section = cleanEstimateImportText(
      draft.section || ESTIMATE_IMPORT_DEFAULT_SECTION,
      ESTIMATE_IMPORT_SECTION_MAX,
    );
    const normalizedName = normalizePriceItemName(name);
    const key = estimateImportKey(kind, normalizedName, unit);
    const existingPriceItemId = existingByKey.get(key) ?? null;
    let duplicateOfRow: number | null = null;

    if (existingPriceItemId === null) {
      duplicateOfRow = firstRowByKey.get(key) ?? null;

      if (duplicateOfRow === null) firstRowByKey.set(key, draft.rowNumber);
    }

    const status: EstimateImportStatus =
      existingPriceItemId !== null || duplicateOfRow !== null
        ? "duplicate"
        : "ok";
    const accepted =
      draft.accepted ?? !(status === "duplicate" && duplicateOfRow !== null);

    return {
      rowNumber: draft.rowNumber,
      kind,
      name,
      unit,
      quantity: draft.quantity,
      price: draft.price,
      section,
      accepted,
      status,
      error: null,
      existingPriceItemId,
      duplicateOfRow,
      quantityMilli,
      priceMinor,
      totalMinor,
    };
  });
}

export type EstimateImportCounts = {
  totalRows: number;
  okRows: number;
  duplicateRows: number;
  errorRows: number;
};

export function estimateImportCounts(
  rows: readonly EstimateImportRowResult[],
): EstimateImportCounts {
  return {
    totalRows: rows.length,
    okRows: rows.filter((row) => row.status === "ok").length,
    duplicateRows: rows.filter((row) => row.status === "duplicate").length,
    errorRows: rows.filter((row) => row.status === "error").length,
  };
}
