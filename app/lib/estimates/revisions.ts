/**
 * Estimate revisions: pure snapshot, comparison and restore-source logic.
 *
 * A revision is a full JSON copy of one document at one moment: the document
 * fields, every section and line (including material links, cost and client
 * visibility), the adjustment and the totals that were shown. It intentionally
 * does not read the live rows again, so later edits and a hard delete of the
 * estimate leave it untouched.
 *
 * Lines are matched by their stable identifier. Snapshot creation keeps the
 * live section and item ids, and restore writes those ids back, so the same
 * line keeps its identity across versions, comparisons and restores.
 */
import { z } from "zod";

import { formatRub } from "../utils/money";
import { formatQuantityMilli } from "../utils/quantity";
import type { PdfEstimateSource } from "./pdf-view";
import {
  lineTotalMinor,
  type AdjustmentKind,
  type EstimateAdjustment,
} from "./totals";
import { readVariantGroup, type BudgetVariant } from "./variants";

export type RevisionKind = "manual" | "send" | "approval" | "restore";

export const REVISION_LABEL_MAX = 200;

export type RevisionDocument = {
  title: string;
  number: string | null;
  /** ISO timestamp, so the snapshot survives JSON round trips unchanged. */
  documentDate: string | null;
  validUntil: string | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
  /** Terms/requisites overrides. Optional so pre-2.0 snapshots still parse. */
  legalName?: string | null;
  inn?: string | null;
  ogrn?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  bankBik?: string | null;
  bankCorrAccount?: string | null;
  termsIncluded?: string | null;
  termsExcluded?: string | null;
  termsDates?: string | null;
  termsPayment?: string | null;
  termsWarranty?: string | null;
  termsForceMajeure?: string | null;
  adjustmentKind: AdjustmentKind;
  adjustmentBasisPoints: number;
  /** The offer the document showed when the version was captured. */
  activeVariant: BudgetVariant;
  /** When the live estimate itself was created; kept for the PDF header. */
  createdAt: string;
};

export type RevisionItem = {
  id: string;
  name: string;
  unit: string;
  quantityMilli: number;
  unitPriceMinor: number;
  priceItemId: string | null;
  kind: string;
  parentItemId: string | null;
  materialPriceItemId: string | null;
  normQuantityMilli: number;
  wasteBasisPoints: number;
  costPriceMinor: number;
  clientVisible: boolean;
  /** standard | comfort | premium, or null for a common line. */
  variantGroup: BudgetVariant | null;
  position: number;
};

export type RevisionSection = {
  id: string;
  title: string;
  position: number;
  items: RevisionItem[];
};

export type RevisionTotals = {
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
  costMinor: number;
  marginMinor: number;
};

export type EstimateRevisionSnapshot = {
  schemaVersion: 1;
  capturedAt: string;
  estimate: RevisionDocument;
  sections: RevisionSection[];
  totals: RevisionTotals;
};

const revisionItemSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  unit: z.string(),
  quantityMilli: z.number().int(),
  unitPriceMinor: z.number().int(),
  priceItemId: z.string().nullable(),
  kind: z.string(),
  parentItemId: z.string().nullable(),
  materialPriceItemId: z.string().nullable(),
  normQuantityMilli: z.number().int(),
  wasteBasisPoints: z.number().int(),
  costPriceMinor: z.number().int(),
  clientVisible: z.boolean(),
  // A version saved before variants existed has no group: its lines are common.
  variantGroup: z
    .enum(["standard", "comfort", "premium"])
    .nullable()
    .default(null),
  position: z.number().int(),
});

const revisionSectionSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  position: z.number().int(),
  items: z.array(revisionItemSchema),
});

const revisionSnapshotSchema: z.ZodType<EstimateRevisionSnapshot> = z.object({
  schemaVersion: z.literal(1),
  capturedAt: z.string(),
  estimate: z.object({
    title: z.string(),
    number: z.string().nullable(),
    documentDate: z.string().nullable(),
    validUntil: z.string().nullable(),
    clientName: z.string().nullable(),
    clientPhone: z.string().nullable(),
    objectName: z.string().nullable(),
    address: z.string().nullable(),
    note: z.string().nullable(),
    legalName: z.string().nullable().optional(),
    inn: z.string().nullable().optional(),
    ogrn: z.string().nullable().optional(),
    bankName: z.string().nullable().optional(),
    bankAccount: z.string().nullable().optional(),
    bankBik: z.string().nullable().optional(),
    bankCorrAccount: z.string().nullable().optional(),
    termsIncluded: z.string().nullable().optional(),
    termsExcluded: z.string().nullable().optional(),
    termsDates: z.string().nullable().optional(),
    termsPayment: z.string().nullable().optional(),
    termsWarranty: z.string().nullable().optional(),
    termsForceMajeure: z.string().nullable().optional(),
    adjustmentKind: z.enum(["none", "discount", "markup"]),
    adjustmentBasisPoints: z.number().int(),
    activeVariant: z
      .enum(["standard", "comfort", "premium"])
      .default("standard"),
    createdAt: z.string(),
  }),
  sections: z.array(revisionSectionSchema),
  totals: z.object({
    subtotalMinor: z.number().int(),
    adjustmentMinor: z.number().int(),
    totalMinor: z.number().int(),
    costMinor: z.number().int(),
    marginMinor: z.number().int(),
  }),
});

/** A document read shape sufficient to build a snapshot. */
export type RevisionSource = {
  title: string;
  number: string | null;
  documentDate: Date | null;
  validUntil: Date | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
  legalName?: string | null;
  inn?: string | null;
  ogrn?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  bankBik?: string | null;
  bankCorrAccount?: string | null;
  termsIncluded?: string | null;
  termsExcluded?: string | null;
  termsDates?: string | null;
  termsPayment?: string | null;
  termsWarranty?: string | null;
  termsForceMajeure?: string | null;
  adjustment: EstimateAdjustment;
  /** The offer the live document is showing; the snapshot keeps it. */
  activeVariant: BudgetVariant;
  createdAt: Date;
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
  costMinor: number;
  marginMinor: number;
  sections: ReadonlyArray<{
    id: string;
    title: string;
    position: number;
    items: ReadonlyArray<{
      id: string;
      name: string;
      unit: string;
      quantityMilli: number;
      unitPriceMinor: number;
      priceItemId: string | null;
      kind: string;
      parentItemId: string | null;
      materialPriceItemId: string | null;
      normQuantityMilli: number;
      wasteBasisPoints: number;
      costPriceMinor: number;
      clientVisible: boolean;
      /** The stored value is free text; the builder normalises it. */
      variantGroup: string | null;
      position: number;
    }>;
  }>;
};

function isoOrNull(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

/** Copy the document into a standalone snapshot; the live rows are not kept. */
export function buildRevisionSnapshot(
  source: RevisionSource,
  capturedAt = new Date(),
): EstimateRevisionSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: capturedAt.toISOString(),
    estimate: {
      title: source.title,
      number: source.number,
      documentDate: isoOrNull(source.documentDate),
      validUntil: isoOrNull(source.validUntil),
      clientName: source.clientName,
      clientPhone: source.clientPhone,
      objectName: source.objectName,
      address: source.address,
      note: source.note,
      legalName: source.legalName ?? null,
      inn: source.inn ?? null,
      ogrn: source.ogrn ?? null,
      bankName: source.bankName ?? null,
      bankAccount: source.bankAccount ?? null,
      bankBik: source.bankBik ?? null,
      bankCorrAccount: source.bankCorrAccount ?? null,
      termsIncluded: source.termsIncluded ?? null,
      termsExcluded: source.termsExcluded ?? null,
      termsDates: source.termsDates ?? null,
      termsPayment: source.termsPayment ?? null,
      termsWarranty: source.termsWarranty ?? null,
      termsForceMajeure: source.termsForceMajeure ?? null,
      adjustmentKind: source.adjustment.kind,
      adjustmentBasisPoints: source.adjustment.basisPoints,
      activeVariant: source.activeVariant,
      createdAt: source.createdAt.toISOString(),
    },
    sections: source.sections.map((section) => ({
      id: section.id,
      title: section.title,
      position: section.position,
      items: section.items.map((item) => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
        priceItemId: item.priceItemId,
        kind: item.kind,
        parentItemId: item.parentItemId,
        materialPriceItemId: item.materialPriceItemId,
        normQuantityMilli: item.normQuantityMilli,
        wasteBasisPoints: item.wasteBasisPoints,
        costPriceMinor: item.costPriceMinor,
        clientVisible: item.clientVisible,
        variantGroup: readVariantGroup(item.variantGroup),
        position: item.position,
      })),
    })),
    totals: {
      subtotalMinor: source.subtotalMinor,
      adjustmentMinor: source.adjustmentMinor,
      totalMinor: source.totalMinor,
      costMinor: source.costMinor,
      marginMinor: source.marginMinor,
    },
  };
}

/** Decode a stored snapshot; null means corrupt or from an unknown version. */
export function parseRevisionSnapshot(
  value: string | unknown,
): EstimateRevisionSnapshot | null {
  let raw = value;

  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }

  const parsed = revisionSnapshotSchema.safeParse(raw);

  return parsed.success ? parsed.data : null;
}

export type RevisionChangeField =
  | "section"
  | "name"
  | "unit"
  | "quantity"
  | "unitPrice"
  | "costPrice"
  | "visibility"
  | "kind"
  | "norm"
  | "waste"
  | "variantGroup";

export type RevisionLine = {
  id: string;
  sectionTitle: string;
  item: RevisionItem;
};

export type RevisionLineChange = {
  /** The stable line id, used as the React key and the matching rule. */
  key: string;
  status: "added" | "removed" | "changed";
  sectionTitle: string;
  name: string;
  unit: string;
  before: RevisionLine | null;
  after: RevisionLine | null;
  fields: RevisionChangeField[];
};

export type RevisionTotalsChange = {
  before: RevisionTotals;
  after: RevisionTotals;
  delta: {
    subtotalMinor: number;
    adjustmentMinor: number;
    totalMinor: number;
    costMinor: number;
    marginMinor: number;
  };
};

export type EstimateRevisionComparison = {
  lines: RevisionLineChange[];
  addedCount: number;
  removedCount: number;
  changedCount: number;
  totals: RevisionTotalsChange;
};

export const REVISION_FIELD_LABELS: Record<RevisionChangeField, string> = {
  section: "Раздел",
  name: "Название",
  unit: "Единица",
  quantity: "Количество",
  unitPrice: "Цена",
  costPrice: "Себестоимость",
  visibility: "Видимость клиенту",
  kind: "Вид строки",
  norm: "Норма материала",
  waste: "Отходы",
  variantGroup: "Вариант бюджета",
};

function changedFields(
  before: RevisionLine,
  after: RevisionLine,
): RevisionChangeField[] {
  const fields: RevisionChangeField[] = [];

  if (before.sectionTitle !== after.sectionTitle) fields.push("section");
  if (before.item.name !== after.item.name) fields.push("name");
  if (before.item.unit !== after.item.unit) fields.push("unit");
  if (before.item.quantityMilli !== after.item.quantityMilli) {
    fields.push("quantity");
  }
  if (before.item.unitPriceMinor !== after.item.unitPriceMinor) {
    fields.push("unitPrice");
  }
  if (before.item.costPriceMinor !== after.item.costPriceMinor) {
    fields.push("costPrice");
  }
  if (before.item.clientVisible !== after.item.clientVisible) {
    fields.push("visibility");
  }
  if (before.item.kind !== after.item.kind) fields.push("kind");
  if (before.item.normQuantityMilli !== after.item.normQuantityMilli) {
    fields.push("norm");
  }
  if (before.item.wasteBasisPoints !== after.item.wasteBasisPoints) {
    fields.push("waste");
  }
  if (before.item.variantGroup !== after.item.variantGroup) {
    fields.push("variantGroup");
  }

  return fields;
}

function collectLines(
  snapshot: EstimateRevisionSnapshot,
): Map<string, RevisionLine> {
  const lines = new Map<string, RevisionLine>();

  for (const section of snapshot.sections) {
    for (const item of section.items) {
      lines.set(item.id, { id: item.id, sectionTitle: section.title, item });
    }
  }

  return lines;
}

function delta(after: number, before: number): number {
  return after - before;
}

/**
 * Compare two snapshots. A line is the same line when its id matches, including
 * a material line. Added and changed lines follow the newer document order;
 * removed lines come after them. Positions and price-list links are not shown
 * as changes: the line keeps its own name and price, so the reader sees what
 * moved the amount.
 */
export function compareRevisionSnapshots(
  before: EstimateRevisionSnapshot,
  after: EstimateRevisionSnapshot,
): EstimateRevisionComparison {
  const beforeLines = collectLines(before);
  const afterLines = collectLines(after);
  const lines: RevisionLineChange[] = [];
  let addedCount = 0;
  let changedCount = 0;

  for (const section of after.sections) {
    for (const item of section.items) {
      const previous = beforeLines.get(item.id);
      const current: RevisionLine = {
        id: item.id,
        sectionTitle: section.title,
        item,
      };

      if (!previous) {
        addedCount += 1;
        lines.push({
          key: item.id,
          status: "added",
          sectionTitle: section.title,
          name: item.name,
          unit: item.unit,
          before: null,
          after: current,
          fields: [],
        });
        continue;
      }

      const fields = changedFields(previous, current);

      if (fields.length === 0) continue;

      changedCount += 1;
      lines.push({
        key: item.id,
        status: "changed",
        sectionTitle: section.title,
        name: item.name,
        unit: item.unit,
        before: previous,
        after: current,
        fields,
      });
    }
  }

  let removedCount = 0;

  for (const section of before.sections) {
    for (const item of section.items) {
      if (afterLines.has(item.id)) continue;

      removedCount += 1;
      lines.push({
        key: item.id,
        status: "removed",
        sectionTitle: section.title,
        name: item.name,
        unit: item.unit,
        before: {
          id: item.id,
          sectionTitle: section.title,
          item,
        },
        after: null,
        fields: [],
      });
    }
  }

  return {
    lines,
    addedCount,
    removedCount,
    changedCount,
    totals: {
      before: before.totals,
      after: after.totals,
      delta: {
        subtotalMinor: delta(
          after.totals.subtotalMinor,
          before.totals.subtotalMinor,
        ),
        adjustmentMinor: delta(
          after.totals.adjustmentMinor,
          before.totals.adjustmentMinor,
        ),
        totalMinor: delta(after.totals.totalMinor, before.totals.totalMinor),
        costMinor: delta(after.totals.costMinor, before.totals.costMinor),
        marginMinor: delta(after.totals.marginMinor, before.totals.marginMinor),
      },
    },
  };
}

function dateOrNull(value: string | null): Date | null {
  if (!value) return null;

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The snapshot as the PDF view model expects it. This is the seam the approval
 * and a versioned PDF use: the document is rendered from the snapshot, never
 * from the rows that may have changed since.
 */
export function revisionSnapshotToPdfSource(
  snapshot: EstimateRevisionSnapshot,
): PdfEstimateSource {
  return {
    title: snapshot.estimate.title,
    number: snapshot.estimate.number,
    documentDate: dateOrNull(snapshot.estimate.documentDate),
    validUntil: dateOrNull(snapshot.estimate.validUntil),
    clientName: snapshot.estimate.clientName,
    clientPhone: snapshot.estimate.clientPhone,
    objectName: snapshot.estimate.objectName,
    address: snapshot.estimate.address,
    note: snapshot.estimate.note,
    legalName: snapshot.estimate.legalName ?? null,
    inn: snapshot.estimate.inn ?? null,
    ogrn: snapshot.estimate.ogrn ?? null,
    bankName: snapshot.estimate.bankName ?? null,
    bankAccount: snapshot.estimate.bankAccount ?? null,
    bankBik: snapshot.estimate.bankBik ?? null,
    bankCorrAccount: snapshot.estimate.bankCorrAccount ?? null,
    termsIncluded: snapshot.estimate.termsIncluded ?? null,
    termsExcluded: snapshot.estimate.termsExcluded ?? null,
    termsDates: snapshot.estimate.termsDates ?? null,
    termsPayment: snapshot.estimate.termsPayment ?? null,
    termsWarranty: snapshot.estimate.termsWarranty ?? null,
    termsForceMajeure: snapshot.estimate.termsForceMajeure ?? null,
    createdAt: dateOrNull(snapshot.estimate.createdAt) ?? new Date(0),
    adjustment: {
      kind: snapshot.estimate.adjustmentKind,
      basisPoints:
        snapshot.estimate.adjustmentKind === "none"
          ? 0
          : snapshot.estimate.adjustmentBasisPoints,
    },
    activeVariant: snapshot.estimate.activeVariant,
    sections: snapshot.sections.map((section) => ({
      title: section.title,
      items: section.items.map((item) => ({
        name: item.name,
        unit: item.unit,
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
        kind: item.kind,
        clientVisible: item.clientVisible,
        costPriceMinor: item.costPriceMinor,
        variantGroup: item.variantGroup,
      })),
    })),
  };
}

/** A line's client amount, safe against a corrupt stored number. */
export function revisionLineTotalMinor(item: RevisionItem): number {
  try {
    return lineTotalMinor(item.quantityMilli, item.unitPriceMinor);
  } catch {
    return 0;
  }
}

/** Human text for one side of a changed field, used by the versions panel. */
export function revisionFieldValue(
  field: RevisionChangeField,
  line: RevisionLine,
): string {
  const item = line.item;

  switch (field) {
    case "section":
      return line.sectionTitle;
    case "name":
      return item.name;
    case "unit":
      return item.unit;
    case "quantity":
      return `${formatQuantityMilli(item.quantityMilli)} ${item.unit}`;
    case "unitPrice":
      return formatRub(item.unitPriceMinor);
    case "costPrice":
      return formatRub(item.costPriceMinor);
    case "visibility":
      return item.clientVisible ? "видна" : "скрыта";
    case "kind":
      return item.kind;
    case "norm":
      return formatQuantityMilli(item.normQuantityMilli);
    case "waste":
      return `${(item.wasteBasisPoints / 100).toFixed(2)}%`;
    case "variantGroup":
      return item.variantGroup ?? "Общий";
  }
}
