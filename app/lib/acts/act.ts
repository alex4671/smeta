/**
 * Acts of performed work: the pure rules behind one document.
 *
 * An act is issued from selected lines of one immutable estimate revision and
 * a fact quantity per line for a period. The module never reads or writes the
 * database, so a unit test, the route and the PDF compute the same kopeck.
 *
 * Money stays in integer kopeck. A line amount is `lineTotalMinor` — the same
 * half-up rounding the estimate uses — the act subtotal is a plain sum of the
 * rounded lines, and the document adjustment is applied to that subtotal once
 * through `adjustmentAmountMinor`. Completion is derived from the issued acts:
 * fact quantities are summed per line and the customer sees the billed amount
 * against the document total, clamped to 100%.
 */
import { z } from "zod";

import {
  localizedBudgetVariant,
  localizedRequisiteFields,
} from "../i18n/domain";
import { DEFAULT_LOCALE, type Locale } from "../i18n/locale";
import { t } from "../i18n/messages";
import type { ParseResult } from "../estimates/inputs";
import { parseDateInput } from "../estimates/inputs";
import type {
  PdfAccess,
  PdfBrand,
  PdfEstimateSource,
  PdfProfileSource,
} from "../estimates/pdf-view";
import { resolveDocumentTerms } from "../estimates/terms";
import {
  adjustmentAmountMinor,
  computeEstimateDocument,
  lineTotalMinor,
  type EstimateAdjustment,
} from "../estimates/totals";
import {
  lineAppliesToVariant,
  readBudgetVariant,
  type BudgetVariant,
} from "../estimates/variants";
import { formatRuDate } from "../utils/dates";
import { formatRub } from "../utils/money";
import { formatPercentBp } from "../utils/percent";
import { formatQuantityMilli, parseQuantityMilli } from "../utils/quantity";

export const ACT_NUMBER_PREFIX = "АКТ";
const ACT_NUMBER_PATTERN = /^АКТ-(\d{4})-(\d+)$/;
const ACT_LINE_FIELD_PATTERN = /^line\.(.+)$/;

/** The basis every line of an act must belong to (a revision or the live doc). */
export type ActDocumentSource = {
  adjustment: EstimateAdjustment;
  activeVariant: BudgetVariant | string | null;
  sections: ReadonlyArray<{
    title: string;
    items: ReadonlyArray<{
      id: string;
      name: string;
      unit: string;
      quantityMilli: number;
      unitPriceMinor: number;
      clientVisible?: boolean;
      variantGroup?: BudgetVariant | string | null;
      kind?: string;
    }>;
  }>;
};

export type ActDocumentLine = {
  lineId: string;
  sectionTitle: string;
  name: string;
  unit: string;
  plannedQuantityMilli: number;
  unitPriceMinor: number;
  plannedAmountMinor: number;
};

/** The customer-facing lines of the document, in document order. */
export function buildActDocumentLines(
  source: ActDocumentSource,
): ActDocumentLine[] {
  const activeVariant = readBudgetVariant(source.activeVariant);
  const lines: ActDocumentLine[] = [];

  for (const section of source.sections) {
    for (const item of section.items) {
      if (item.clientVisible === false) continue;
      if (
        !lineAppliesToVariant(
          { kind: item.kind, variantGroup: item.variantGroup },
          activeVariant,
        )
      ) {
        continue;
      }

      lines.push({
        lineId: item.id,
        sectionTitle: section.title,
        name: item.name,
        unit: item.unit,
        plannedQuantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
        plannedAmountMinor: lineTotalMinor(
          item.quantityMilli,
          item.unitPriceMinor,
        ),
      });
    }
  }

  return lines;
}

/** The document total the act's percentage is measured against. */
export function actDocumentTotalMinor(
  source: ActDocumentSource,
  lines: readonly ActDocumentLine[] = buildActDocumentLines(source),
): number {
  return computeEstimateDocument(
    [
      {
        items: lines.map((line) => ({
          quantityMilli: line.plannedQuantityMilli,
          unitPriceMinor: line.unitPriceMinor,
        })),
      },
    ],
    source.adjustment,
  ).totalMinor;
}

export type ActIssueLineInput = {
  lineId: string;
  quantityMilli: number;
};

export type ActIssueInput = {
  periodStart: Date;
  periodEnd: Date;
  /** Explicit confirmation after the duplicate-period warning. */
  confirmDuplicate: boolean;
  lines: ActIssueLineInput[];
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

/**
 * Parse the act form: a period, an optional duplicate confirmation and one
 * `line.<id>` quantity per selected estimate line. An empty or zero quantity is
 * not a performed line, so it is simply omitted.
 */
export function parseActIssueInput(
  formData: FormData,
): ParseResult<ActIssueInput> {
  const start = parseDateInput(text(formData, "periodStart"));

  if (!start.ok) return start;
  if (!start.value) {
    return { ok: false, error: "Укажите начало периода." };
  }

  const end = parseDateInput(text(formData, "periodEnd"));

  if (!end.ok) return end;
  if (!end.value) {
    return { ok: false, error: "Укажите конец периода." };
  }

  if (start.value.getTime() > end.value.getTime()) {
    return {
      ok: false,
      error: "Начало периода не может быть позже его конца.",
    };
  }

  const lines = new Map<string, number>();

  for (const [name, value] of formData.entries()) {
    const match = ACT_LINE_FIELD_PATTERN.exec(name);

    if (!match) continue;

    const raw = typeof value === "string" ? value.trim() : "";

    if (raw.length === 0) continue;

    const quantity = parseQuantityMilli(raw);

    if (quantity === null) {
      return {
        ok: false,
        error: "Объём указывается числом не больше трёх знаков после запятой.",
      };
    }

    if (quantity === 0) continue;

    lines.set(match[1]!, quantity);
  }

  if (lines.size === 0) {
    return {
      ok: false,
      error: "Введите фактический объём хотя бы по одной позиции.",
    };
  }

  return {
    ok: true,
    value: {
      periodStart: start.value,
      periodEnd: end.value,
      confirmDuplicate: formData.get("confirmDuplicate") === "1",
      lines: [...lines.entries()].map(([lineId, quantityMilli]) => ({
        lineId,
        quantityMilli,
      })),
    },
  };
}

export function formatActNumber(sequence: number, date: Date): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error("Act sequence must be a positive integer.");
  }

  return (
    ACT_NUMBER_PREFIX +
    "-" +
    String(date.getUTCFullYear()).padStart(4, "0") +
    "-" +
    String(sequence).padStart(4, "0")
  );
}

/** The next free sequence for the act's own document year, per owner. */
export function nextActSequence(
  numbers: readonly string[],
  date: Date,
): number {
  const year = date.getUTCFullYear();
  let highest = 0;

  for (const number of numbers) {
    const match = ACT_NUMBER_PATTERN.exec(number);

    if (!match || Number(match[1]) !== year) continue;

    highest = Math.max(highest, Number(match[2]));
  }

  return highest + 1;
}

export function actPeriodLabel(start: Date, end: Date): string {
  return formatRuDate(start) + " — " + formatRuDate(end);
}

export type ActPeriodSource = {
  periodStart: Date;
  periodEnd: Date;
  number: string;
};

/** The one duplicate rule: another act of the same estimate, same period. */
export function findDuplicateAct<T extends ActPeriodSource>(
  acts: readonly T[],
  periodStart: Date,
  periodEnd: Date,
): T | null {
  return (
    acts.find(
      (act) =>
        act.periodStart.getTime() === periodStart.getTime() &&
        act.periodEnd.getTime() === periodEnd.getTime(),
    ) ?? null
  );
}

/** Quantities already closed by earlier acts, summed by estimate line id. */
export function closedQuantities(
  acts: ReadonlyArray<{ lines: ReadonlyArray<ActIssueLineInput> }>,
): Map<string, number> {
  const closed = new Map<string, number>();

  for (const act of acts) {
    for (const line of act.lines) {
      closed.set(
        line.lineId,
        (closed.get(line.lineId) ?? 0) + line.quantityMilli,
      );
    }
  }

  return closed;
}

export type ActLineAmount = {
  lineId: string;
  quantityMilli: number;
  unitPriceMinor: number;
  amountMinor: number;
};

export type ActTotals = {
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
};

/**
 * The money of one act. Each line is rounded once, the adjustment is applied
 * to the act subtotal once, and the total never goes negative. A full act over
 * the whole document therefore equals the document total to the kopeck.
 */
export function computeActTotals(
  lines: readonly ActLineAmount[],
  adjustment: EstimateAdjustment,
): ActTotals {
  const subtotalMinor = lines.reduce((sum, line) => sum + line.amountMinor, 0);
  const adjustmentMinor = adjustmentAmountMinor(subtotalMinor, adjustment);

  return {
    subtotalMinor,
    adjustmentMinor,
    totalMinor: Math.max(0, subtotalMinor + adjustmentMinor),
  };
}

export type ActProgressLine = ActDocumentLine & {
  closedQuantityMilli: number;
  remainingQuantityMilli: number;
  percentBasisPoints: number;
};

export type ActProgress = {
  percentBasisPoints: number;
  complete: boolean;
  actCount: number;
  closedTotalMinor: number;
  documentTotalMinor: number;
  lines: ActProgressLine[];
};

/**
 * The customer's progress, derived from every issued act of the estimate.
 * Quantities are per line and cannot mix units, so the overall percentage is
 * money based: the billed act totals against the document total. When every
 * line is fully closed the result is exactly 100%, regardless of the kopeck
 * rounding of several partial acts.
 */
export function computeActProgress(
  source: ActDocumentSource,
  acts: ReadonlyArray<{
    lines: ReadonlyArray<ActIssueLineInput>;
    totals: { totalMinor: number };
  }>,
): ActProgress {
  const documentLines = buildActDocumentLines(source);
  const closed = closedQuantities(acts);
  const documentTotalMinor = actDocumentTotalMinor(source, documentLines);
  const closedTotalMinor = acts.reduce(
    (sum, act) => sum + act.totals.totalMinor,
    0,
  );
  const lines = documentLines.map<ActProgressLine>((line) => {
    const closedQuantityMilli = Math.min(
      closed.get(line.lineId) ?? 0,
      line.plannedQuantityMilli,
    );
    const percentBasisPoints =
      line.plannedQuantityMilli === 0
        ? 10_000
        : Math.min(
            10_000,
            Math.round(
              (closedQuantityMilli * 10_000) / line.plannedQuantityMilli,
            ),
          );

    return {
      ...line,
      closedQuantityMilli,
      remainingQuantityMilli: Math.max(
        0,
        line.plannedQuantityMilli - closedQuantityMilli,
      ),
      percentBasisPoints,
    };
  });
  const allClosed =
    lines.length > 0 &&
    lines.every(
      (line) => line.closedQuantityMilli >= line.plannedQuantityMilli,
    );
  const percentBasisPoints = allClosed
    ? 10_000
    : documentTotalMinor === 0
      ? 0
      : Math.max(
          0,
          Math.min(
            9_999,
            Math.round((closedTotalMinor * 10_000) / documentTotalMinor),
          ),
        );

  return {
    percentBasisPoints,
    complete: allClosed,
    actCount: acts.length,
    closedTotalMinor,
    documentTotalMinor,
    lines,
  };
}

export type ActSnapshotRequisite = {
  field: string;
  label: string;
  value: string;
};

export type ActSnapshotLine = {
  lineId: string;
  sectionTitle: string;
  name: string;
  unit: string;
  plannedQuantityMilli: number;
  quantityMilli: number;
  unitPriceMinor: number;
  amountMinor: number;
};

export type ActSnapshot = {
  schemaVersion: 1;
  seller: {
    name: string | null;
    requisites: ActSnapshotRequisite[];
  };
  buyer: {
    name: string | null;
    phone: string | null;
  };
  basis: {
    title: string;
    number: string | null;
    /** ISO timestamp of the estimate document date, or null. */
    documentDate: string | null;
    variant: BudgetVariant;
    revisionNumber: number;
  };
  objectName: string | null;
  address: string | null;
  /** The reported period as ISO day timestamps. */
  period: { start: string; end: string };
  lines: ActSnapshotLine[];
  totals: {
    subtotalMinor: number;
    adjustmentMinor: number;
    totalMinor: number;
    documentTotalMinor: number;
    percentBasisPoints: number;
  };
};

const requisiteSchema = z.object({
  field: z.string(),
  label: z.string(),
  value: z.string(),
});

const snapshotSchema: z.ZodType<ActSnapshot> = z.object({
  schemaVersion: z.literal(1),
  seller: z.object({
    name: z.string().nullable(),
    requisites: z.array(requisiteSchema),
  }),
  buyer: z.object({
    name: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  basis: z.object({
    title: z.string(),
    number: z.string().nullable(),
    documentDate: z.string().nullable(),
    variant: z.enum(["standard", "comfort", "premium"]),
    revisionNumber: z.number().int(),
  }),
  objectName: z.string().nullable(),
  address: z.string().nullable(),
  period: z.object({ start: z.string(), end: z.string() }),
  lines: z.array(
    z.object({
      lineId: z.string().min(1),
      sectionTitle: z.string(),
      name: z.string(),
      unit: z.string(),
      plannedQuantityMilli: z.number().int(),
      quantityMilli: z.number().int(),
      unitPriceMinor: z.number().int(),
      amountMinor: z.number().int(),
    }),
  ),
  totals: z.object({
    subtotalMinor: z.number().int(),
    adjustmentMinor: z.number().int(),
    totalMinor: z.number().int(),
    documentTotalMinor: z.number().int(),
    percentBasisPoints: z.number().int(),
  }),
});

function optional(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Copy the document heading, buyer, seller requisites and the selected lines
 * at issue time. The later estimate edit or profile edit does not rewrite the
 * act: the snapshot is the document.
 */
export function buildActSnapshot(args: {
  source: ActDocumentSource;
  document: PdfEstimateSource;
  profile: PdfProfileSource | null;
  revisionNumber: number;
  periodStart: Date;
  periodEnd: Date;
  lines: readonly ActSnapshotLine[];
  totals: ActTotals;
  documentTotalMinor: number;
  percentBasisPoints: number;
}): ActSnapshot {
  const resolved = resolveDocumentTerms(args.document, args.profile);
  const legalName =
    resolved.requisites.find((item) => item.field === "legalName")?.value ??
    null;

  return {
    schemaVersion: 1,
    seller: {
      name: optional(args.profile?.displayName) ?? legalName,
      requisites: resolved.requisites.map((item) => ({
        field: item.field,
        label: item.label,
        value: item.value,
      })),
    },
    buyer: {
      name: optional(args.document.clientName),
      phone: optional(args.document.clientPhone),
    },
    basis: {
      title: args.document.title,
      number: optional(args.document.number),
      documentDate: args.document.documentDate
        ? args.document.documentDate.toISOString()
        : null,
      variant: readBudgetVariant(args.document.activeVariant),
      revisionNumber: args.revisionNumber,
    },
    objectName: optional(args.document.objectName),
    address: optional(args.document.address),
    period: {
      start: args.periodStart.toISOString(),
      end: args.periodEnd.toISOString(),
    },
    lines: args.lines.map((line) => ({ ...line })),
    totals: {
      subtotalMinor: args.totals.subtotalMinor,
      adjustmentMinor: args.totals.adjustmentMinor,
      totalMinor: args.totals.totalMinor,
      documentTotalMinor: args.documentTotalMinor,
      percentBasisPoints: args.percentBasisPoints,
    },
  };
}

export function parseActSnapshot(value: string | unknown): ActSnapshot | null {
  let raw = value;

  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }

  const parsed = snapshotSchema.safeParse(raw);

  return parsed.success ? parsed.data : null;
}

/** The fact lines of a stored act, for the cumulative progress calculation. */
export function actSnapshotLines(snapshot: ActSnapshot): ActIssueLineInput[] {
  return snapshot.lines.map((line) => ({
    lineId: line.lineId,
    quantityMilli: line.quantityMilli,
  }));
}

/** A stored act in the shape `computeActProgress` consumes. */
export function actProgressEntry(snapshot: ActSnapshot): {
  lines: ActIssueLineInput[];
  totals: { totalMinor: number };
} {
  return {
    lines: actSnapshotLines(snapshot),
    totals: { totalMinor: snapshot.totals.totalMinor },
  };
}

export type ActPdfShare = {
  url: string;
  qrDataUrl: string;
};

export type ActPdfSource = {
  number: string;
  documentDate: Date;
  amountMinor: number;
  percentBasisPoints: number;
  /** The stored ActSnapshot JSON. */
  snapshot: string;
};

export type ActPdfLine = {
  number: string;
  name: string;
  unit: string;
  plannedQuantityLabel: string;
  quantityLabel: string;
  unitPriceLabel: string;
  amountLabel: string;
};

export type ActPdfView = {
  /** The customer's language; every fixed label below is already localized. */
  locale: Locale;
  number: string;
  documentDateLabel: string;
  periodLabel: string;
  seller: {
    name: string | null;
    requisites: ActSnapshotRequisite[];
  };
  buyer: {
    name: string | null;
    phone: string | null;
  };
  basis: {
    title: string;
    number: string | null;
    documentDateLabel: string | null;
    variantLabel: string;
    revisionNumber: number;
  };
  objectName: string | null;
  address: string | null;
  lines: ActPdfLine[];
  subtotalLabel: string;
  adjustment: { label: string; amountLabel: string } | null;
  totalLabel: string;
  percentLabel: string;
  closedTotalLabel: string;
  documentTotalLabel: string;
  signature: string | null;
  stamp: string | null;
  share: ActPdfShare | null;
  watermark: boolean;
  /** The white-label accent and logo, or null for the default document. */
  brand: PdfBrand | null;
};

function isoDateLabel(value: string | null): string | null {
  if (!value) return null;

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : formatRuDate(date);
}

function adjustmentLabel(
  snapshot: ActSnapshot,
  locale: Locale,
): { label: string; amountLabel: string } | null {
  if (snapshot.totals.adjustmentMinor === 0) return null;

  return {
    label: t(
      locale,
      snapshot.totals.adjustmentMinor < 0
        ? "pdf.discountShort"
        : "pdf.markupShort",
    ),
    amountLabel: formatRub(snapshot.totals.adjustmentMinor),
  };
}

/**
 * The formatted PDF model. The layout never re-derives a total; labels come
 * from the stored snapshot, and the signature images come from the profile
 * exactly as on the estimate PDF.
 */
export function buildActPdfView(
  source: ActPdfSource,
  profile: PdfProfileSource | null,
  share: ActPdfShare | null,
  access: PdfAccess = { pro: true },
  locale: Locale = DEFAULT_LOCALE,
  brand: PdfBrand | null = null,
): ActPdfView | null {
  const snapshot = parseActSnapshot(source.snapshot);

  if (!snapshot) return null;

  return {
    locale,
    number: source.number,
    documentDateLabel: formatRuDate(source.documentDate),
    periodLabel: actPeriodLabel(
      new Date(snapshot.period.start),
      new Date(snapshot.period.end),
    ),
    seller: {
      name: optional(snapshot.seller.name),
      requisites: localizedRequisiteFields(locale, snapshot.seller.requisites),
    },
    buyer: {
      name: optional(snapshot.buyer.name),
      phone: optional(snapshot.buyer.phone),
    },
    basis: {
      title: snapshot.basis.title,
      number: optional(snapshot.basis.number),
      documentDateLabel: isoDateLabel(snapshot.basis.documentDate),
      variantLabel: localizedBudgetVariant(locale, snapshot.basis.variant),
      revisionNumber: snapshot.basis.revisionNumber,
    },
    objectName: optional(snapshot.objectName),
    address: optional(snapshot.address),
    lines: snapshot.lines.map((line, index) => ({
      number: String(index + 1),
      name: line.name,
      unit: line.unit,
      plannedQuantityLabel: formatQuantityMilli(line.plannedQuantityMilli),
      quantityLabel: formatQuantityMilli(line.quantityMilli),
      unitPriceLabel: formatRub(line.unitPriceMinor),
      amountLabel: formatRub(line.amountMinor),
    })),
    subtotalLabel: formatRub(snapshot.totals.subtotalMinor),
    adjustment: adjustmentLabel(snapshot, locale),
    totalLabel: formatRub(snapshot.totals.totalMinor),
    percentLabel: formatPercentBp(snapshot.totals.percentBasisPoints) + "%",
    closedTotalLabel: formatRub(source.amountMinor),
    documentTotalLabel: formatRub(snapshot.totals.documentTotalMinor),
    signature: optional(profile?.signatureDataUrl),
    stamp: optional(profile?.stampDataUrl),
    share,
    watermark: access.watermark ?? !access.pro,
    brand,
  };
}

const FORBIDDEN_FILENAME_CHARS = /[\\/:*?"<>|]/g;

function filenamePart(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\s+/g, "-")
    .replace(FORBIDDEN_FILENAME_CHARS, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function isoDate(value: Date): string {
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");

  return `${value.getUTCFullYear()}-${month}-${day}`;
}

/** "Акт-АКТ-2026-0001-2026-12-03.pdf", with the word in the chosen language. */
export function actPdfFilename(
  source: {
    number: string;
    documentDate: Date;
  },
  locale: Locale = DEFAULT_LOCALE,
): string {
  return (
    [
      t(locale, "pdf.filenameAct"),
      filenamePart(source.number),
      isoDate(source.documentDate),
    ]
      .filter((part) => part.length > 0)
      .join("-") + ".pdf"
  );
}
