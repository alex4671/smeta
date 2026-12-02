/**
 * Turning mapped spreadsheet rows into catalogue positions.
 *
 * Validation is not re-implemented here: a row is fed through the same
 * `parsePriceItemInput` the manual form uses, so a name limit or a money rule
 * cannot drift between the two entry points. On top of that this module owns
 * the duplicate rule — the same owner + kind + normalized name + unit key the
 * unique index enforces — so the preview can show the decision before any
 * write happens.
 */
import type { PriceItemInput } from "./inputs";
import { parsePriceItemInput } from "./inputs";
import type { ImportDraft, ImportTargetField } from "./import-sheet";
import {
  isPriceItemKind,
  normalizePriceItemName,
  type PriceItemKind,
} from "./price-items";

export type ExistingPriceItem = {
  id: string;
  kind: string;
  /** The stored key, already collapsed and lowercased. */
  normalizedName: string;
  unit: string;
};

export type ImportRowStatus = "ok" | "duplicate" | "error";

export type ImportRowResult = {
  rowNumber: number;
  status: ImportRowStatus;
  /** The parsed position, also for a duplicate: the preview shows both. */
  input: PriceItemInput | null;
  /** The first reason the row cannot be imported as is. */
  error: string | null;
  /** A catalogue row the duplicate matches, if it already exists. */
  existingItemId: string | null;
  /** The earlier row in the same file this one repeats. */
  duplicateOfRow: number | null;
};

const KIND_WORDS: Record<PriceItemKind, readonly string[]> = {
  work: ["работа", "работы", "раб", "work"],
  material: ["материал", "материалы", "мат", "material"],
};

/** `null` means "not empty, but not a kind"; an empty cell uses the default. */
export function normalizeImportKind(value: string): PriceItemKind | null {
  const needle = value.trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");

  if (needle.length === 0) return null;

  for (const kind of ["work", "material"] as const) {
    if (KIND_WORDS[kind].includes(needle)) return kind;
  }

  return null;
}

/**
 * Prices come from Excel as text or as a number; users also paste «1 200 ₽»
 * and «1200 руб.». The currency word is noise, the number is not re-rounded.
 */
export function cleanImportMoney(value: string): string {
  return value
    .replaceAll("\u00a0", " ")
    .replaceAll("₽", "")
    .replace(/руб\.?/gi, " ")
    .replace(/(^|\s)р\.(?=\s|$)/gi, " ")
    .trim();
}

export function priceItemKey(
  kind: string,
  normalizedName: string,
  unit: string,
): string {
  return kind + "\u0000" + normalizedName + "\u0000" + unit;
}

function errorRow(rowNumber: number, error: string): ImportRowResult {
  return {
    rowNumber,
    status: "error",
    input: null,
    error,
    existingItemId: null,
    duplicateOfRow: null,
  };
}

function rowForm(draft: ImportDraft, kind: PriceItemKind): FormData {
  const price = draft.values.price.trim();
  const form = new FormData();

  form.set("kind", kind);
  form.set("name", draft.values.name);
  form.set("unit", draft.values.unit);
  form.set("price", price.length === 0 ? "0" : cleanImportMoney(price));
  form.set("cost", cleanImportMoney(draft.values.cost));
  form.set("category", draft.values.category);
  form.set("sku", draft.values.sku);
  form.set("supplier", draft.values.supplier);

  return form;
}

/**
 * Validate every draft and mark the duplicates. An earlier valid row reserves
 * its key, so a repeat later in the same file points at the row that would be
 * written first instead of silently becoming a second catalogue position.
 */
export function buildImportRows(
  drafts: readonly ImportDraft[],
  existing: readonly ExistingPriceItem[],
  defaultKind: PriceItemKind,
): ImportRowResult[] {
  const existingByKey = new Map<string, string>();
  const firstRowByKey = new Map<string, number>();

  for (const item of existing) {
    if (!isPriceItemKind(item.kind)) continue;

    existingByKey.set(
      priceItemKey(item.kind, item.normalizedName, item.unit),
      item.id,
    );
  }

  return drafts.map((draft) => {
    const rawKind = draft.values.kind.trim();
    const kind =
      rawKind.length === 0 ? defaultKind : normalizeImportKind(rawKind);

    if (kind === null) {
      return errorRow(draft.rowNumber, "Вид позиции: работа или материал.");
    }

    const parsed = parsePriceItemInput(rowForm(draft, kind));

    if (!parsed.ok) return errorRow(draft.rowNumber, parsed.error);

    const input = parsed.value;
    const key = priceItemKey(
      input.kind,
      normalizePriceItemName(input.name),
      input.unit,
    );
    const existingItemId = existingByKey.get(key) ?? null;

    if (existingItemId !== null) {
      return {
        rowNumber: draft.rowNumber,
        status: "duplicate",
        input,
        error: null,
        existingItemId,
        duplicateOfRow: null,
      };
    }

    const duplicateOfRow = firstRowByKey.get(key) ?? null;

    if (duplicateOfRow !== null) {
      return {
        rowNumber: draft.rowNumber,
        status: "duplicate",
        input,
        error: null,
        existingItemId: null,
        duplicateOfRow,
      };
    }

    firstRowByKey.set(key, draft.rowNumber);

    return {
      rowNumber: draft.rowNumber,
      status: "ok",
      input,
      error: null,
      existingItemId: null,
      duplicateOfRow: null,
    };
  });
}

/** The columns a report may quote; kept here so the route cannot invent one. */
export const IMPORT_ROW_TEXT_FIELDS: readonly ImportTargetField[] = [
  "name",
  "unit",
  "category",
  "sku",
  "supplier",
];
