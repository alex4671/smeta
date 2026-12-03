/**
 * The pure rules of an estimate audit.
 *
 * A document becomes a snapshot of lines, then two separate lists:
 *
 * - facts — things the document itself proves: a line total that does not
 *   multiply, a declared total that does not add up, the same position twice;
 * - assumptions — judgements that need checking: a price above the owner's
 *   catalogue or the regional index, and heuristic omissions.
 *
 * The split is the product rule, not a presentation detail. A fact is safe to
 * state; an assumption must carry its source and the evidence that produced
 * it. No model output ever becomes a price: the model may only add questions
 * and possible gaps, which is why its answer has no money fields at all.
 *
 * Parsing is deliberately honest. CSV and .xlsx are read; an old .xls, a PDF
 * and a photo are refused with a sentence instead of pretending to recognise
 * them. Text input uses the same four-column shape, so the free lead magnet
 * works without an upload and without OCR.
 */
import { lineTotalMinor } from "../estimates/totals";
import { sortedBy } from "../utils/sort";
import { categorySlug } from "../price-index/slug";
import { cleanImportMoney } from "../price-list/import-rows";
import { formatRub, parseRubMinor } from "../utils/money";
import { parseQuantityMilli } from "../utils/quantity";
import type { AiAuditGap, AiAuditResponse, AiPriceItem } from "./provider";

export type AuditSource = "text" | "csv" | "xlsx" | "own";

export const AUDIT_MAX_LINES = 200;
export const AUDIT_MAX_QUESTIONS = 12;
export const AUDIT_TITLE_MAX = 200;
export const AUDIT_TEXT_MAX = 100_000;

/** Ten thousand units at one million rubles keeps every total a safe integer. */
export const AUDIT_MAX_QUANTITY_MILLI = 10_000_000;
export const AUDIT_MAX_PRICE_MINOR = 100_000_000;

/** A price above the catalogue by 15% is worth a look, not a verdict. */
export const AUDIT_OVER_PRICE_BASIS_POINTS = 1_500;

/** The regional p75 is a band edge, so allow a 10% margin before calling it high. */
export const AUDIT_OVER_REGION_BASIS_POINTS = 1_000;

export type AuditInputLine = {
  /** The line or spreadsheet row number the report points at. */
  rowNumber: number;
  name: string;
  unit: string;
  quantityMilli: number;
  unitPriceMinor: number;
  /** The total as written in the source, when it has one. */
  lineTotalMinor: number | null;
  section: string;
  /** Set when the line came from the owner's saved estimate. */
  priceItemId: string | null;
};

export type AuditInput = {
  title: string;
  source: AuditSource;
  fileName: string;
  lines: AuditInputLine[];
  /** The grand total as written in the source, when it has one. */
  declaredTotalMinor: number | null;
};

export type AuditSeverity = "high" | "medium" | "low";

export type AuditFactKind =
  | "arithmetic_line"
  | "arithmetic_total"
  | "duplicate"
  | "empty_quantity";

export type AuditFact = {
  id: string;
  kind: AuditFactKind;
  severity: AuditSeverity;
  title: string;
  detail: string;
  lineRefs: number[];
  /** Present for an arithmetic finding: both sides of the equation. */
  money: {
    expectedMinor: number;
    actualMinor: number;
    differenceMinor: number;
  } | null;
};

export type AuditAssumptionKind =
  | "over_price_list"
  | "over_region"
  | "missing_preparation"
  | "missing_materials"
  | "material_without_work"
  | "work_without_material"
  | "ai_gap";

export type AuditAssumptionSource =
  | "price_list"
  | "region_index"
  | "heuristic"
  | "ai";

export type AuditEvidence = {
  /** The line's unit price. */
  amountMinor: number;
  /** The catalogue price, regional p75, or another server-owned figure. */
  referenceMinor: number;
  differenceMinor: number;
  referenceLabel: string;
};

export type AuditAssumption = {
  id: string;
  kind: AuditAssumptionKind;
  source: AuditAssumptionSource;
  severity: AuditSeverity;
  title: string;
  detail: string;
  lineRefs: number[];
  evidence: AuditEvidence | null;
};

export type AuditQuestion = {
  id: string;
  text: string;
  lineRefs: number[];
};

export type AuditReport = {
  lineCount: number;
  totalMinor: number;
  declaredTotalMinor: number | null;
  regionCode: string | null;
  regionName: string | null;
  facts: AuditFact[];
  assumptions: AuditAssumption[];
  questions: AuditQuestion[];
};

export type AuditCounts = {
  arithmetic: number;
  duplicates: number;
  empty: number;
  overPriceList: number;
  overRegion: number;
  gaps: number;
  aiGaps: number;
};

export type AuditSummary = {
  lineCount: number;
  totalMinor: number;
  declaredTotalMinor: number | null;
  factCount: number;
  assumptionCount: number;
  questionCount: number;
  counts: AuditCounts;
  topFacts: AuditFact[];
  topAssumptions: AuditAssumption[];
  topQuestions: AuditQuestion[];
};

export type AuditRegionGroup = {
  categorySlug: string;
  unit: string;
  medianMinor: number;
  p25Minor: number;
  p75Minor: number;
};

export type AuditRegion = {
  code: string;
  name: string;
};

export type AuditTextResult =
  | { ok: true; input: AuditInput }
  | {
      ok: false;
      error: string;
      lineErrors: Array<{ rowNumber: number; message: string }>;
    };

export type AuditTableResult =
  | { ok: true; input: AuditInput }
  | {
      ok: false;
      error: string;
      lineErrors: Array<{ rowNumber: number; message: string }>;
    };

const STOPWORDS = new Set([
  "работ",
  "работы",
  "работа",
  "материал",
  "материалы",
  "стен",
  "стена",
  "стены",
  "пол",
  "пола",
  "полы",
  "потолок",
  "потолка",
  "потолки",
  "помещение",
  "помещения",
  "объект",
  "объекта",
  "и",
  "в",
  "на",
  "с",
  "по",
  "для",
  "под",
  "из",
]);

const MATERIAL_MARKERS =
  /(материал|плитк|керамогранит|обои|краск|грунт|ламинат|плинтус|кабел|труб|гипсокартон|цемент|песок|бетон|утеплител|профил)/u;
const WORK_MARKERS =
  /(работ|монтаж|демонтаж|укладк|покрас|поклейк|штукатур|шпакл|стяжк|облицов|установк|сборк|разбор|устройств)/u;
const FINISHING_MARKERS =
  /(покрас|поклейк|укладк|облицов|ламинат|плитк|шпакл)/u;
const PREPARATION_MARKERS = /(штукатур|шпакл|стяжк|грунт)/u;
const DEMOLITION_MARKERS = /(демонтаж|снос|разбор)/u;
const TILE_MATERIAL_MARKERS = /(плитк|керамогранит)/u;
const TILE_WORK_MARKERS = /(укладк|облицов)/u;

/** Collapse punctuation, case and ё so the same position has one key. */
export function foldText(value: string): string {
  return value
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The unit key shared with the regional index: «м²» and «м2» are one unit. */
export function unitKey(value: string): string {
  const unit = foldText(value)
    .replace(/²/g, "2")
    .replace(/³/g, "3")
    .replace(/\s+/g, " ");

  if (
    unit === "м2" ||
    unit === "кв м" ||
    unit === "квм" ||
    unit === "квадратный метр" ||
    unit === "квадратных метров"
  ) {
    return "м2";
  }

  if (
    unit === "м п" ||
    unit === "мп" ||
    unit === "п м" ||
    unit === "пм" ||
    unit === "погонный метр" ||
    unit === "погонных метров"
  ) {
    return "м п";
  }

  if (unit === "шт" || unit === "штука" || unit === "штук") return "шт";
  if (unit === "компл" || unit === "комплект") return "компл";
  if (unit === "м3" || unit === "куб м" || unit === "кубм") return "м3";

  return unit;
}

function significantRoots(value: string): string[] {
  const roots = foldText(value)
    .split(" ")
    .filter(
      (word) =>
        word.length >= 4 &&
        !STOPWORDS.has(word) &&
        !/^\d+([.,]\d+)?$/.test(word),
    )
    .map((word) => word.slice(0, 5));

  return [...new Set(roots)];
}

function rootMatches(left: string, right: string): boolean {
  if (left.length < 4 || right.length < 4) return false;
  if (left === right) return true;

  return (
    left.startsWith(right) ||
    right.startsWith(left) ||
    left.slice(0, 4) === right.slice(0, 4)
  );
}

/**
 * Resolve one uploaded line against the owner's catalogue. A match needs a
 * compatible unit and a majority of the catalogue name's roots, so
 * «шпаклёвка стен» does not become «штукатурка стен» just because both mention
 * a wall.
 */
export function matchPriceItem(
  line: Pick<AuditInputLine, "name" | "unit">,
  priceItems: readonly AiPriceItem[],
): AiPriceItem | null {
  const lineName = foldText(line.name);
  const lineUnit = unitKey(line.unit);

  if (lineName.length === 0 || lineUnit.length === 0) return null;

  const lineRoots = significantRoots(line.name);
  let best: { item: AiPriceItem; score: number } | null = null;

  for (const item of priceItems) {
    if (unitKey(item.unit) !== lineUnit) continue;

    if (foldText(item.name) === lineName) return item;
    if (lineRoots.length === 0) continue;

    const itemRoots = significantRoots(item.name);

    if (itemRoots.length === 0) continue;

    const overlap = itemRoots.filter((itemRoot) =>
      lineRoots.some((lineRoot) => rootMatches(itemRoot, lineRoot)),
    ).length;

    if (overlap === 0) continue;

    const coverage = overlap / itemRoots.length;
    const reverse = overlap / lineRoots.length;
    const score = coverage * 0.7 + reverse * 0.3;

    if (score < 0.6) continue;

    if (!best || score > best.score) best = { item, score };
  }

  return best?.item ?? null;
}

function parseAuditQuantity(value: string): number | null {
  const compact = value.replace(/\s+/g, "");
  const match = /^(\d+(?:[.,]\d{1,3})?)(?:[^\d.,].*)?$/u.exec(compact);

  if (!match) return null;

  return parseQuantityMilli(match[1].replace(",", "."));
}

function parseAuditMoney(value: string): number | null {
  const cleaned = cleanImportMoney(value).replace(/\s+/g, "");

  if (cleaned.length === 0) return null;

  const amount = parseRubMinor(cleaned);

  return amount !== null && amount >= 0 ? amount : null;
}

function exceedsAuditBounds(
  quantityMilli: number,
  unitPriceMinor: number,
): boolean {
  return (
    quantityMilli > AUDIT_MAX_QUANTITY_MILLI ||
    unitPriceMinor > AUDIT_MAX_PRICE_MINOR
  );
}

function cleanTitle(value: string, fallback: string): string {
  const title = value.replace(/\s+/g, " ").trim().slice(0, AUDIT_TITLE_MAX);

  return title.length > 0 ? title : fallback;
}

function lineError(
  rowNumber: number,
  message: string,
): { rowNumber: number; message: string } {
  return { rowNumber, message };
}

const HEADER_WORDS = {
  name: [
    "наименование",
    "название",
    "работа",
    "работы",
    "позиция",
    "вид работ",
  ],
  unit: ["единица", "ед изм", "ед. изм", "ед", "изм"],
  quantity: ["количество", "кол во", "кол-во", "объем", "объём", "кол"],
  price: ["цена", "расценка", "unit price", "price"],
  total: ["сумма", "итого", "стоимость", "total"],
  section: ["раздел", "глава", "этап", "участок", "section"],
} as const;

type HeaderTarget = keyof typeof HEADER_WORDS;

function headerColumn(
  headers: readonly string[],
  target: HeaderTarget,
): number {
  const words = HEADER_WORDS[target];

  for (let index = 0; index < headers.length; index += 1) {
    const header = foldText(headers[index] ?? "");

    if (words.some((word) => header.includes(word))) return index;
  }

  return -1;
}

function looksLikeHeader(cells: readonly string[]): boolean {
  const joined = foldText(cells.join(" "));

  return (
    joined.includes("наимен") ||
    (joined.includes("цена") &&
      (joined.includes("кол") || joined.includes("ед")))
  );
}

function totalFromCells(value: string): number | null {
  return parseAuditMoney(value);
}

/**
 * Parse the pasted table. The accepted line is
 * `Название; Единица; Количество; Цена[; Сумма][; Раздел]`; a line that
 * starts with «Итого» sets the declared total. A malformed line rejects the
 * whole input rather than silently dropping a position the report should see.
 */
export function parseAuditText(
  text: string,
  options: { title?: string; fileName?: string } = {},
): AuditTextResult {
  if (text.trim().length === 0) {
    return { ok: false, error: "Вставьте строки сметы.", lineErrors: [] };
  }

  if (text.length > AUDIT_TEXT_MAX) {
    return {
      ok: false,
      error: "Текст больше 100 000 символов. Загрузите таблицу файлом.",
      lineErrors: [],
    };
  }

  const lines: AuditInputLine[] = [];
  const errors: Array<{ rowNumber: number; message: string }> = [];
  let declaredTotalMinor: number | null = null;

  for (const [index, rawLine] of text.split(/\r\n|\n|\r/u).entries()) {
    const line = rawLine.trim();

    if (line.length === 0) continue;

    const rowNumber = index + 1;
    const totalMatch =
      /^(?:итого|всего|итог)(?=\s|:|$)[^\d]*([\d\s.,]+)/iu.exec(line);

    if (totalMatch) {
      const total = totalFromCells(totalMatch[1]);

      if (total === null) {
        errors.push(lineError(rowNumber, "Не удалось прочитать итог."));
      } else if (declaredTotalMinor === null) {
        declaredTotalMinor = total;
      }

      continue;
    }

    const separator = line.includes("|")
      ? "|"
      : line.includes(";")
        ? ";"
        : line.includes("\t")
          ? "\t"
          : null;

    if (separator === null) {
      errors.push(
        lineError(
          rowNumber,
          "Разделите поля знаком «;» или «|»: название; единица; количество; цена.",
        ),
      );
      continue;
    }

    const cells = line.split(separator).map((cell) => cell.trim());

    if (looksLikeHeader(cells)) continue;

    if (cells.length < 4) {
      errors.push(
        lineError(
          rowNumber,
          "Нужны четыре поля: название; единица; количество; цена.",
        ),
      );
      continue;
    }

    const [
      name = "",
      unit = "",
      quantityText = "",
      priceText = "",
      totalText = "",
    ] = cells.slice(0, 5);
    const quantity = parseAuditQuantity(quantityText);
    const price = parseAuditMoney(priceText);
    const lineTotal = totalText.length > 0 ? parseAuditMoney(totalText) : null;

    if (name.length === 0 || name.length > 500) {
      errors.push(
        lineError(rowNumber, "Название пустое или длиннее 500 символов."),
      );
      continue;
    }

    if (quantity === null) {
      errors.push(lineError(rowNumber, "Не удалось прочитать количество."));
      continue;
    }

    if (price === null) {
      errors.push(lineError(rowNumber, "Не удалось прочитать цену."));
      continue;
    }

    if (exceedsAuditBounds(quantity, price)) {
      errors.push(
        lineError(
          rowNumber,
          "Слишком большое количество или цена для проверки.",
        ),
      );
      continue;
    }

    if (totalText.length > 0 && lineTotal === null) {
      errors.push(lineError(rowNumber, "Не удалось прочитать сумму строки."));
      continue;
    }

    lines.push({
      rowNumber,
      name,
      unit: unit.slice(0, 50),
      quantityMilli: quantity,
      unitPriceMinor: price,
      lineTotalMinor: lineTotal,
      section: (cells[5] ?? "").slice(0, 200),
      priceItemId: null,
    });
  }

  if (errors.length > 0) {
    return {
      ok: false,
      error: "Исправьте строки с ошибками и повторите.",
      lineErrors: errors,
    };
  }

  if (lines.length === 0) {
    return {
      ok: false,
      error: "В тексте нет ни одной позиции.",
      lineErrors: [],
    };
  }

  if (lines.length > AUDIT_MAX_LINES) {
    return {
      ok: false,
      error: `В смете больше ${AUDIT_MAX_LINES} строк. Разбейте её на части.`,
      lineErrors: [],
    };
  }

  return {
    ok: true,
    input: {
      title: cleanTitle(options.title ?? "", "Проверка сметы"),
      source: "text",
      fileName: options.fileName ?? "",
      lines,
      declaredTotalMinor,
    },
  };
}

/**
 * Read a spreadsheet/CSV table with a header row. Columns are found by their
 * names, not by position, because a real estimate exported from Excel moves
 * «Сумма» before or after «Цена» all the time. A missing unit is tolerated
 * (the report then asks for it), a missing name, quantity or price is not.
 */
export function parseAuditTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  options: { title?: string; fileName?: string; source: "csv" | "xlsx" } = {
    source: "csv",
  },
): AuditTableResult {
  if (headers.length === 0) {
    return {
      ok: false,
      error: "В файле нет строки заголовков.",
      lineErrors: [],
    };
  }

  const nameColumn = headerColumn(headers, "name");
  const unitColumn = headerColumn(headers, "unit");
  const quantityColumn = headerColumn(headers, "quantity");
  const priceColumn = headerColumn(headers, "price");
  const totalColumn = headerColumn(headers, "total");
  const sectionColumn = headerColumn(headers, "section");

  if (nameColumn < 0 || quantityColumn < 0 || priceColumn < 0) {
    return {
      ok: false,
      error:
        "Не найдены колонки названия, количества и цены. Заголовки: " +
        headers.join(", ") +
        ".",
      lineErrors: [],
    };
  }

  const lines: AuditInputLine[] = [];
  const errors: Array<{ rowNumber: number; message: string }> = [];
  let declaredTotalMinor: number | null = null;

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2;
    const name = (row[nameColumn] ?? "").trim();
    const unit = unitColumn >= 0 ? (row[unitColumn] ?? "").trim() : "";
    const quantityText = (row[quantityColumn] ?? "").trim();
    const priceText = (row[priceColumn] ?? "").trim();
    const totalText = totalColumn >= 0 ? (row[totalColumn] ?? "").trim() : "";

    if (
      name.length === 0 &&
      quantityText.length === 0 &&
      priceText.length === 0 &&
      totalText.length === 0
    ) {
      continue;
    }

    if (/^(итого|всего|итог)(?=\s|:|$)/iu.test(name)) {
      const total = totalFromCells(totalText) ?? totalFromCells(priceText);

      if (total !== null && declaredTotalMinor === null) {
        declaredTotalMinor = total;
      }

      continue;
    }

    if (name.length === 0) {
      errors.push(lineError(rowNumber, "Пустое название позиции."));
      continue;
    }

    if (name.length > 500) {
      errors.push(lineError(rowNumber, "Название длиннее 500 символов."));
      continue;
    }

    const quantity = parseAuditQuantity(quantityText);

    if (quantity === null) {
      errors.push(lineError(rowNumber, "Не удалось прочитать количество."));
      continue;
    }

    const price = parseAuditMoney(priceText);

    if (price === null) {
      errors.push(lineError(rowNumber, "Не удалось прочитать цену."));
      continue;
    }

    if (exceedsAuditBounds(quantity, price)) {
      errors.push(
        lineError(
          rowNumber,
          "Слишком большое количество или цена для проверки.",
        ),
      );
      continue;
    }

    const lineTotal = totalText.length > 0 ? parseAuditMoney(totalText) : null;

    if (totalText.length > 0 && lineTotal === null) {
      errors.push(lineError(rowNumber, "Не удалось прочитать сумму строки."));
      continue;
    }

    lines.push({
      rowNumber,
      name,
      unit: unit.slice(0, 50),
      quantityMilli: quantity,
      unitPriceMinor: price,
      lineTotalMinor: lineTotal,
      section:
        sectionColumn >= 0 ? (row[sectionColumn] ?? "").slice(0, 200) : "",
      priceItemId: null,
    });
  }

  if (errors.length > 0) {
    return {
      ok: false,
      error: "Исправьте строки с ошибками и повторите.",
      lineErrors: errors,
    };
  }

  if (lines.length === 0) {
    return {
      ok: false,
      error: "В файле нет ни одной позиции.",
      lineErrors: [],
    };
  }

  if (lines.length > AUDIT_MAX_LINES) {
    return {
      ok: false,
      error: `В смете больше ${AUDIT_MAX_LINES} строк. Разбейте её на части.`,
      lineErrors: [],
    };
  }

  return {
    ok: true,
    input: {
      title: cleanTitle(options.title ?? "", "Проверка сметы"),
      source: options.source,
      fileName: options.fileName ?? "",
      lines,
      declaredTotalMinor,
    },
  };
}

function findingId(prefix: string, refs: readonly number[]): string {
  return prefix + ":" + refs.join(",");
}

function assumptionId(
  kind: AuditAssumptionKind,
  refs: readonly number[],
  suffix = "",
): string {
  return kind + ":" + refs.join(",") + (suffix.length > 0 ? ":" + suffix : "");
}

function exceeds(
  amountMinor: number,
  referenceMinor: number,
  basisPoints: number,
): boolean {
  if (referenceMinor <= 0 || amountMinor <= referenceMinor) return false;

  return (
    BigInt(amountMinor) * 10_000n >
    BigInt(referenceMinor) * (10_000n + BigInt(basisPoints))
  );
}

function severityFor(ratioPercent: number): AuditSeverity {
  return ratioPercent >= 50 ? "high" : ratioPercent >= 15 ? "medium" : "low";
}

function percentAbove(amountMinor: number, referenceMinor: number): number {
  if (referenceMinor <= 0) return 0;

  return Math.round(((amountMinor - referenceMinor) / referenceMinor) * 100);
}

function safeTotal(lines: readonly AuditInputLine[]): number {
  let total = 0n;

  for (const line of lines) {
    total += BigInt(lineTotalMinor(line.quantityMilli, line.unitPriceMinor));
  }

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Audit total is outside the safe integer range.");
  }

  return Number(total);
}

function addQuestion(
  questions: AuditQuestion[],
  text: string,
  lineRefs: readonly number[],
  seen: Set<string>,
): void {
  const clean = text.replace(/\s+/g, " ").trim();

  if (clean.length === 0 || questions.length >= AUDIT_MAX_QUESTIONS) return;

  const key = foldText(clean);

  if (seen.has(key)) return;

  seen.add(key);
  questions.push({
    id: "question:" + questions.length + ":" + lineRefs.join(","),
    text: clean,
    lineRefs: sortedBy([...new Set(lineRefs)], (left, right) => left - right),
  });
}

/**
 * Produce the deterministic report. It is the only place that creates a money
 * finding, and every reference comes from an argument: the owner's catalogue
 * or a published regional aggregate. A model cannot reach this function.
 */
export function buildAuditReport(params: {
  input: AuditInput;
  priceItems?: readonly AiPriceItem[];
  region?: AuditRegion | null;
  regionGroups?: readonly AuditRegionGroup[];
}): AuditReport {
  const { input } = params;
  const priceItems = params.priceItems ?? [];
  const regionGroups = params.regionGroups ?? [];
  const totalMinor = safeTotal(input.lines);
  const facts: AuditFact[] = [];
  const assumptions: AuditAssumption[] = [];
  const questions: AuditQuestion[] = [];
  const questionKeys = new Set<string>();
  const duplicateGroups = new Map<string, AuditInputLine[]>();

  for (const line of input.lines) {
    const expected = lineTotalMinor(line.quantityMilli, line.unitPriceMinor);

    if (line.quantityMilli === 0) {
      facts.push({
        id: findingId("empty", [line.rowNumber]),
        kind: "empty_quantity",
        severity: "medium",
        title: "Нулевое количество",
        detail: `Строка ${line.rowNumber}: «${line.name}» — количество 0. Позиция не попадёт в итог.`,
        lineRefs: [line.rowNumber],
        money: null,
      });
    }

    if (line.lineTotalMinor !== null && line.lineTotalMinor !== expected) {
      const difference = line.lineTotalMinor - expected;
      const ratio = percentAbove(
        Math.max(line.lineTotalMinor, expected),
        Math.min(line.lineTotalMinor, expected),
      );

      facts.push({
        id: findingId("arithmetic-line", [line.rowNumber]),
        kind: "arithmetic_line",
        severity: ratio >= 5 ? "high" : "medium",
        title: `Сумма строки ${line.rowNumber} не сходится`,
        detail:
          `«${line.name}»: ${line.quantityMilli / 1_000} × ${formatRub(line.unitPriceMinor)} = ${formatRub(expected)}, ` +
          `а в документе ${formatRub(line.lineTotalMinor)} (разница ${formatRub(Math.abs(difference))}).`,
        lineRefs: [line.rowNumber],
        money: {
          expectedMinor: expected,
          actualMinor: line.lineTotalMinor,
          differenceMinor: difference,
        },
      });

      addQuestion(
        questions,
        `Проверьте строку ${line.rowNumber}: почему сумма отличается от количества на цену?`,
        [line.rowNumber],
        questionKeys,
      );
    }

    const key = foldText(line.name) + "\u0000" + unitKey(line.unit);
    const group = duplicateGroups.get(key) ?? [];

    group.push(line);
    duplicateGroups.set(key, group);
  }

  for (const group of duplicateGroups.values()) {
    if (group.length < 2) continue;

    const refs = group.map((line) => line.rowNumber);
    const prices = [...new Set(group.map((line) => line.unitPriceMinor))];
    const priceNote =
      prices.length > 1
        ? " Цены в повторяющихся строках разные — это особенно важно проверить."
        : "";

    facts.push({
      id: findingId("duplicate", refs),
      kind: "duplicate",
      severity: "high",
      title: "Дублирующаяся позиция",
      detail:
        `«${group[0]!.name}» (${group[0]!.unit || "без единицы"}) встречается в строках ${refs.join(", ")}.` +
        priceNote,
      lineRefs: refs,
      money: null,
    });

    addQuestion(
      questions,
      `Строки ${refs.join(", ")} повторяют одну позицию. Это разные объёмы или дубль?`,
      refs,
      questionKeys,
    );
  }

  if (
    input.declaredTotalMinor !== null &&
    input.declaredTotalMinor !== totalMinor
  ) {
    const difference = input.declaredTotalMinor - totalMinor;

    facts.push({
      id: findingId(
        "arithmetic-total",
        input.lines.map((line) => line.rowNumber),
      ),
      kind: "arithmetic_total",
      severity: "high",
      title: "Итог сметы не сходится",
      detail:
        `Сумма строк ${formatRub(totalMinor)}, а заявленный итог ${formatRub(input.declaredTotalMinor)} ` +
        `(разница ${formatRub(Math.abs(difference))}).`,
      lineRefs: [],
      money: {
        expectedMinor: totalMinor,
        actualMinor: input.declaredTotalMinor,
        differenceMinor: difference,
      },
    });

    addQuestion(
      questions,
      "Какой итог считать верным: сумма строк или заявленная в документе?",
      [],
      questionKeys,
    );
  }

  for (const line of input.lines) {
    const direct =
      line.priceItemId !== null
        ? (priceItems.find((item) => item.id === line.priceItemId) ?? null)
        : null;
    const item = direct ?? matchPriceItem(line, priceItems);

    if (!item) continue;

    if (
      exceeds(
        line.unitPriceMinor,
        item.priceMinor,
        AUDIT_OVER_PRICE_BASIS_POINTS,
      )
    ) {
      const difference = line.unitPriceMinor - item.priceMinor;
      const percent = percentAbove(line.unitPriceMinor, item.priceMinor);

      assumptions.push({
        id: assumptionId("over_price_list", [line.rowNumber]),
        kind: "over_price_list",
        source: "price_list",
        severity: severityFor(percent),
        title: "Цена выше вашего прайса",
        detail:
          `Строка ${line.rowNumber}: «${line.name}» — ${formatRub(line.unitPriceMinor)} за ${line.unit || "единицу"}, ` +
          `в вашем прайсе «${item.name}» стоит ${formatRub(item.priceMinor)} (+ ${percent}%).`,
        lineRefs: [line.rowNumber],
        evidence: {
          amountMinor: line.unitPriceMinor,
          referenceMinor: item.priceMinor,
          differenceMinor: difference,
          referenceLabel: "Цена в вашем прайсе",
        },
      });

      addQuestion(
        questions,
        `Строка ${line.rowNumber}: что входит в цену выше вашего прайса на ${percent}%?`,
        [line.rowNumber],
        questionKeys,
      );
    }

    if (item.category.trim().length === 0) continue;

    const slug = categorySlug(item.category);
    const key = unitKey(line.unit);
    const group = regionGroups.find(
      (candidate) =>
        candidate.categorySlug === slug && unitKey(candidate.unit) === key,
    );

    if (!group || group.p75Minor <= 0) continue;

    if (
      exceeds(
        line.unitPriceMinor,
        group.p75Minor,
        AUDIT_OVER_REGION_BASIS_POINTS,
      )
    ) {
      const difference = line.unitPriceMinor - group.p75Minor;
      const percent = percentAbove(line.unitPriceMinor, group.p75Minor);

      assumptions.push({
        id: assumptionId("over_region", [line.rowNumber]),
        kind: "over_region",
        source: "region_index",
        severity: severityFor(percent),
        title: "Цена выше регионального ориентира",
        detail:
          `Строка ${line.rowNumber}: «${line.name}» — ${formatRub(line.unitPriceMinor)} за ${line.unit}, ` +
          `региональный ориентир по категории «${item.category}»: медиана ${formatRub(group.medianMinor)}, ` +
          `верхняя граница ${formatRub(group.p75Minor)} (p75). Это предположение, а не приговор: состав работ мог отличаться.`,
        lineRefs: [line.rowNumber],
        evidence: {
          amountMinor: line.unitPriceMinor,
          referenceMinor: group.p75Minor,
          differenceMinor: difference,
          referenceLabel: "Региональный ориентир (p75)",
        },
      });

      addQuestion(
        questions,
        `Строка ${line.rowNumber}: чем объясняется цена выше регионального ориентира?`,
        [line.rowNumber],
        questionKeys,
      );
    }
  }

  const names = input.lines.map((line) => foldText(line.name));
  const hasWorks = names.some((name) => WORK_MARKERS.test(name));
  const hasMaterials = names.some((name) => MATERIAL_MARKERS.test(name));
  const hasFinishing = names.some((name) => FINISHING_MARKERS.test(name));
  const hasPreparation = names.some((name) => PREPARATION_MARKERS.test(name));
  const hasDemolition = names.some((name) => DEMOLITION_MARKERS.test(name));
  const hasTileMaterial = names.some((name) =>
    TILE_MATERIAL_MARKERS.test(name),
  );
  const hasTileWork = names.some((name) => TILE_WORK_MARKERS.test(name));

  if (hasWorks && !hasMaterials) {
    assumptions.push({
      id: assumptionId("missing_materials", []),
      kind: "missing_materials",
      source: "heuristic",
      severity: "low",
      title: "Материалы не указаны",
      detail:
        "В смете есть работы, но нет ни одной строки материала. Проверьте, входят ли материалы в цену работ или их забыли.",
      lineRefs: [],
      evidence: null,
    });
    addQuestion(
      questions,
      "Входят ли материалы в стоимость работ или их нужно добавить отдельными строками?",
      [],
      questionKeys,
    );
  }

  if (!hasWorks && hasMaterials) {
    assumptions.push({
      id: assumptionId("material_without_work", []),
      kind: "material_without_work",
      source: "heuristic",
      severity: "medium",
      title: "Нет работ, только материалы",
      detail:
        "В смете перечислены материалы, но не видно работ по их укладке или монтажу. Проверьте, не пропущен ли раздел работ.",
      lineRefs: [],
      evidence: null,
    });
    addQuestion(
      questions,
      "Какие работы входят в смету кроме материалов?",
      [],
      questionKeys,
    );
  }

  if (hasFinishing && !hasPreparation && !hasDemolition) {
    assumptions.push({
      id: assumptionId("missing_preparation", []),
      kind: "missing_preparation",
      source: "heuristic",
      severity: "medium",
      title: "Нет подготовки и демонтажа",
      detail:
        "В смете есть чистовые работы, но нет демонтажа, штукатурки, шпаклёвки, стяжки или грунтования. Проверьте, не пропущен ли подготовительный этап.",
      lineRefs: [],
      evidence: null,
    });
    addQuestion(
      questions,
      "Нужны ли демонтаж и подготовка поверхностей перед чистовыми работами?",
      [],
      questionKeys,
    );
  }

  if (hasTileMaterial && !hasTileWork) {
    assumptions.push({
      id: assumptionId("material_without_work", [], "tile"),
      kind: "material_without_work",
      source: "heuristic",
      severity: "medium",
      title: "Плитка без укладки",
      detail:
        "Плитка или керамогранит указаны, но работы по укладке или облицовке не найдены.",
      lineRefs: input.lines
        .filter((line) => TILE_MATERIAL_MARKERS.test(foldText(line.name)))
        .map((line) => line.rowNumber),
      evidence: null,
    });
    addQuestion(
      questions,
      "Укладка плитки входит в смету или считается отдельно?",
      [],
      questionKeys,
    );
  }

  if (hasTileWork && !hasTileMaterial) {
    assumptions.push({
      id: assumptionId("work_without_material", [], "tile"),
      kind: "work_without_material",
      source: "heuristic",
      severity: "low",
      title: "Укладка без материала",
      detail:
        "Работы по укладке плитки есть, а сама плитка или керамогранит не указаны. Уточните, покупает ли материал заказчик.",
      lineRefs: input.lines
        .filter((line) => TILE_WORK_MARKERS.test(foldText(line.name)))
        .map((line) => line.rowNumber),
      evidence: null,
    });
    addQuestion(
      questions,
      "Кто покупает плитку и керамогранит для этих работ?",
      [],
      questionKeys,
    );
  }

  if (input.declaredTotalMinor === null) {
    addQuestion(
      questions,
      "В документе не указан итог. Пришлите итоговую сумму, чтобы сверить арифметику.",
      [],
      questionKeys,
    );
  }

  if (input.lines.some((line) => line.unit.trim().length === 0)) {
    addQuestion(
      questions,
      "У некоторых строк нет единицы измерения. Уточните, за что указана цена.",
      input.lines
        .filter((line) => line.unit.trim().length === 0)
        .map((line) => line.rowNumber),
      questionKeys,
    );
  }

  return {
    lineCount: input.lines.length,
    totalMinor,
    declaredTotalMinor: input.declaredTotalMinor,
    regionCode: params.region?.code ?? null,
    regionName: params.region?.name ?? null,
    facts: sortedBy(facts, bySeverityThenRow),
    assumptions: sortedBy(assumptions, bySeverityThenRow),
    questions,
  };
}

function bySeverityThenRow(
  left: { severity: AuditSeverity; lineRefs: readonly number[] },
  right: { severity: AuditSeverity; lineRefs: readonly number[] },
): number {
  const order = { high: 0, medium: 1, low: 2 } as const;
  const severity = order[left.severity] - order[right.severity];

  if (severity !== 0) return severity;

  return (left.lineRefs[0] ?? 0) - (right.lineRefs[0] ?? 0);
}

export function summarizeAuditReport(report: AuditReport): AuditSummary {
  const counts: AuditCounts = {
    arithmetic: report.facts.filter((fact) =>
      fact.kind.startsWith("arithmetic"),
    ).length,
    duplicates: report.facts.filter((fact) => fact.kind === "duplicate").length,
    empty: report.facts.filter((fact) => fact.kind === "empty_quantity").length,
    overPriceList: report.assumptions.filter(
      (assumption) => assumption.kind === "over_price_list",
    ).length,
    overRegion: report.assumptions.filter(
      (assumption) => assumption.kind === "over_region",
    ).length,
    gaps: report.assumptions.filter(
      (assumption) => assumption.source === "heuristic",
    ).length,
    aiGaps: report.assumptions.filter(
      (assumption) => assumption.source === "ai",
    ).length,
  };

  return {
    lineCount: report.lineCount,
    totalMinor: report.totalMinor,
    declaredTotalMinor: report.declaredTotalMinor,
    factCount: report.facts.length,
    assumptionCount: report.assumptions.length,
    questionCount: report.questions.length,
    counts,
    topFacts: report.facts.slice(0, 3),
    topAssumptions: report.assumptions.slice(0, 2),
    topQuestions: report.questions.slice(0, 2),
  };
}

const MONEY_CLAIM =
  /\d[\d\s\u00a0]*(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|рублей|рубля|р\.)(?=\s|$|[.,;:!?)])/iu;

/**
 * A model may phrase a question or a possible gap, but it may not put a price
 * into the report. Any sentence carrying a ruble amount is dropped; contacts
 * are redacted for the same reason they are redacted before a draft call.
 */
export function sanitizeProviderText(value: string): string | null {
  const text = value
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, "[email]")
    .replace(
      /(?:\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/gu,
      "[телефон]",
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);

  if (text.length === 0 || MONEY_CLAIM.test(text)) return null;

  return text;
}

function providerRefs(
  refs: readonly number[],
  validRows: ReadonlySet<number>,
): number[] {
  return sortedBy(
    [...new Set(refs)].filter((ref) => validRows.has(ref)),
    (a, b) => a - b,
  );
}

/**
 * Add the provider's questions and possible gaps to the deterministic report.
 * The model's money is impossible by construction: its answer has no price
 * field, and any sentence with an explicit ruble amount is dropped here. A
 * provider gap is always an `ai` assumption, never a fact.
 */
export function mergeProviderAudit(
  report: AuditReport,
  response: Pick<AiAuditResponse, "gaps" | "questions">,
  validRows: ReadonlySet<number>,
): AuditReport {
  const assumptions = [...report.assumptions];
  const questions = [...report.questions];
  const questionKeys = new Set(
    questions.map((question) => foldText(question.text)),
  );
  const assumptionKeys = new Set(
    assumptions.map((assumption) =>
      foldText(assumption.title + " " + assumption.detail),
    ),
  );

  for (const gap of response.gaps.slice(0, 5)) {
    const name = sanitizeProviderText(gap.name);
    const reason = sanitizeProviderText(gap.reason);
    const refs = providerRefs(gap.lineRefs, validRows);

    if (name === null && reason === null) continue;

    const title = name ?? "Возможный пропуск";
    const detail = reason ?? "Проверьте, не пропущен ли этот раздел.";
    const key = foldText(title + " " + detail);

    if (assumptionKeys.has(key)) continue;

    assumptionKeys.add(key);
    assumptions.push({
      id: assumptionId("ai_gap", refs, String(assumptions.length)),
      kind: "ai_gap",
      source: "ai",
      severity: "low",
      title,
      detail,
      lineRefs: refs,
      evidence: null,
    });
  }

  for (const raw of response.questions.slice(0, 6)) {
    const text = sanitizeProviderText(raw);

    if (text === null) continue;

    const key = foldText(text);

    if (questionKeys.has(key)) continue;

    questionKeys.add(key);
    questions.push({
      id: "question:ai:" + questions.length,
      text,
      lineRefs: [],
    });
  }

  return {
    ...report,
    facts: [...report.facts],
    assumptions: sortedBy(assumptions, bySeverityThenRow),
    questions: questions.slice(0, AUDIT_MAX_QUESTIONS),
  };
}

/** A compact document for the provider: no client, address, phone or price. */
export function auditDocumentForProvider(
  input: AuditInput,
  report: AuditReport,
  priceItems: readonly AiPriceItem[],
): {
  regionName: string | null;
  lines: Array<{
    rowNumber: number;
    name: string;
    unit: string;
    quantityMilli: number;
    section: string;
    catalogueName: string | null;
  }>;
  factKinds: string[];
  assumptionKinds: string[];
} {
  return {
    regionName: report.regionName,
    lines: input.lines.map((line) => {
      const item =
        (line.priceItemId !== null
          ? priceItems.find((candidate) => candidate.id === line.priceItemId)
          : null) ?? matchPriceItem(line, priceItems);

      return {
        rowNumber: line.rowNumber,
        name: line.name,
        unit: line.unit,
        quantityMilli: line.quantityMilli,
        section: line.section,
        catalogueName: item?.name ?? null,
      };
    }),
    factKinds: [...new Set(report.facts.map((fact) => fact.kind))],
    assumptionKinds: [
      ...new Set(report.assumptions.map((assumption) => assumption.kind)),
    ],
  };
}

/** The server-side provider seam expects this shape, so keep the alias local. */
export type AuditProviderGap = AiAuditGap;
