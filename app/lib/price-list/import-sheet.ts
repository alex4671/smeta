/**
 * Column mapping between a price-list file and a price item.
 *
 * The importer never guesses silently at write time: a guess only fills the
 * form, and the user confirms or changes it. Name and unit are required
 * because together they are the uniqueness key; the rest is optional.
 */
import type { ParseResult } from "../estimates/inputs";

export const IMPORT_TARGET_FIELDS = [
  "name",
  "unit",
  "price",
  "cost",
  "category",
  "sku",
  "supplier",
  "kind",
] as const;

export type ImportTargetField = (typeof IMPORT_TARGET_FIELDS)[number];

export const IMPORT_FIELD_LABELS: Record<ImportTargetField, string> = {
  name: "Название",
  unit: "Единица",
  price: "Цена",
  cost: "Себестоимость",
  category: "Категория",
  sku: "Артикул",
  supplier: "Поставщик",
  kind: "Вид",
};

export type ColumnMapping = Record<ImportTargetField, number | null>;

export type ImportSheet = {
  headers: string[];
  rows: string[][];
};

export type ImportDraft = {
  rowNumber: number;
  values: Record<ImportTargetField, string>;
};

/** A stable priority: cost claims «себестоимость» before price sees «стоим». */
const GUESS_ORDER: readonly ImportTargetField[] = [
  "cost",
  "price",
  "name",
  "unit",
  "category",
  "sku",
  "supplier",
  "kind",
];

const HINTS: Record<ImportTargetField, readonly string[]> = {
  name: ["наимен", "назван", "позиц", "работ", "name", "item", "title"],
  unit: ["единиц", "единица", "ед изм", "ед.", "изм", "unit", "uom"],
  price: ["цена", "стоим", "расцен", "price", "amount"],
  cost: ["себестоим", "закуп", "cost", "primecost"],
  category: ["категор", "раздел", "групп", "category", "group"],
  sku: ["артикул", "sku", "код", "article"],
  supplier: ["поставщ", "supplier", "vendor", "продав"],
  kind: ["вид", "тип", "kind", "type"],
};

function normalizeHeader(header: string): string {
  return header
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function emptyMapping(): ColumnMapping {
  return {
    name: null,
    unit: null,
    price: null,
    cost: null,
    category: null,
    sku: null,
    supplier: null,
    kind: null,
  };
}

/**
 * Fill the form from header names. Each column is used at most once, so a
 * second «Цена» column does not become the cost by accident.
 */
export function guessColumnMapping(headers: readonly string[]): ColumnMapping {
  const mapping = emptyMapping();
  const used = new Set<number>();
  const normalized = headers.map(normalizeHeader);

  for (const field of GUESS_ORDER) {
    for (let index = 0; index < normalized.length; index += 1) {
      if (used.has(index)) continue;

      const header = normalized[index]!;

      const matches = HINTS[field].some(
        (hint) =>
          header.includes(hint) || (field === "unit" && header === "ед"),
      );

      if (matches) {
        mapping[field] = index;
        used.add(index);
        break;
      }
    }
  }

  return mapping;
}

/** Name and unit are the uniqueness key, so they must be mapped. */
export function validateColumnMapping(
  mapping: ColumnMapping,
  headerCount: number,
): ParseResult<ColumnMapping> {
  for (const field of IMPORT_TARGET_FIELDS) {
    const index = mapping[field];

    if (index === null) continue;

    if (!Number.isInteger(index) || index < 0 || index >= headerCount) {
      return {
        ok: false,
        error: `Колонка «${IMPORT_FIELD_LABELS[field]}» не найдена в файле.`,
      };
    }
  }

  if (mapping.name === null) {
    return { ok: false, error: "Выберите колонку с названием позиции." };
  }

  if (mapping.unit === null) {
    return { ok: false, error: "Выберите колонку с единицей измерения." };
  }

  return { ok: true, value: mapping };
}

/**
 * Map page rows to drafts. The header is row 1, so the first data row is row
 * 2 — the same number the report shows. A row whose mapped cells are all
 * empty is padding, not an error.
 */
export function sheetToDrafts(
  sheet: ImportSheet,
  mapping: ColumnMapping,
): ImportDraft[] {
  const drafts: ImportDraft[] = [];

  sheet.rows.forEach((cells, index) => {
    const values = emptyMapping() as unknown as Record<
      ImportTargetField,
      string
    >;
    let any = false;

    for (const field of IMPORT_TARGET_FIELDS) {
      const column = mapping[field];

      if (column === null) {
        values[field] = "";
        continue;
      }

      const value = (cells[column] ?? "").trim();

      values[field] = value;
      if (value.length > 0) any = true;
    }

    if (any) drafts.push({ rowNumber: index + 2, values });
  });

  return drafts;
}
