/**
 * Pure rules for the procurement list: what to buy for an estimate, in what
 * quantity, grouped by supplier and category, and what the owner marked.
 *
 * The estimate remains the source of truth. A material line that follows a
 * work derives its quantity from the work (quantity × norm + waste), exactly
 * like the editor and the PDF do. Saved decisions are applied on top: a manual
 * quantity overrides the derived one, a chosen supplier overrides the
 * catalogue, and a status or note never changes the document.
 *
 * The list is owner-only. Nothing in this module is read by the public page,
 * the PDF or the client export; the page that renders it is behind the
 * authenticated shell.
 */
import { lineTotalMinor, materialQuantityMilli } from "../estimates/totals";
import {
  lineAppliesToVariant,
  type BudgetVariant,
} from "../estimates/variants";
import { parseRubMinor } from "../utils/money";
import { formatQuantityMilli, parseQuantityMilli } from "../utils/quantity";

export const PROCUREMENT_STATUSES = [
  "needed",
  "ordered",
  "purchased",
  "not_needed",
] as const;

export type ProcurementStatus = (typeof PROCUREMENT_STATUSES)[number];

export const DEFAULT_PROCUREMENT_STATUS: ProcurementStatus = "needed";

export const PROCUREMENT_STATUS_LABELS: Record<ProcurementStatus, string> = {
  needed: "Нужно купить",
  ordered: "Заказано",
  purchased: "Куплено",
  not_needed: "Не нужно",
};

export function isProcurementStatus(
  value: unknown,
): value is ProcurementStatus {
  return (
    typeof value === "string" &&
    (PROCUREMENT_STATUSES as readonly string[]).includes(value)
  );
}

/** The column is free text, so an unknown stored value reads as "needed". */
export function readProcurementStatus(value: unknown): ProcurementStatus {
  return isProcurementStatus(value) ? value : DEFAULT_PROCUREMENT_STATUS;
}

export function procurementStatusLabel(value: unknown): string {
  return PROCUREMENT_STATUS_LABELS[readProcurementStatus(value)];
}

export const UNASSIGNED_SUPPLIER = "Без поставщика";
export const UNASSIGNED_CATEGORY = "Без категории";

export const PROCUREMENT_SUPPLIER_MAX = 200;
export const PROCUREMENT_NOTE_MAX = 2000;
export const PROCUREMENT_OFFER_NOTE_MAX = 1000;

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

/** One estimate line as the procurement aggregation reads it. */
export type ProcurementEstimateItem = {
  id: string;
  name: string;
  unit: string;
  kind: string;
  parentItemId: string | null;
  quantityMilli: number;
  normQuantityMilli: number;
  wasteBasisPoints: number;
  costPriceMinor: number;
  variantGroup: string | null;
  materialPriceItemId?: string | null;
  priceItemId?: string | null;
};

export type ProcurementEstimateSection = {
  items: readonly ProcurementEstimateItem[];
};

/** Live catalogue values for the position a material line came from. */
export type ProcurementCatalogEntry = {
  category: string;
  supplier: string | null;
};

export type ProcurementMaterial = {
  id: string;
  name: string;
  unit: string;
  category: string;
  supplier: string | null;
  quantityMilli: number;
  costPriceMinor: number;
};

function safeLineTotal(quantityMilli: number, unitPriceMinor: number): number {
  try {
    return lineTotalMinor(quantityMilli, unitPriceMinor);
  } catch {
    return 0;
  }
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readNullableText(value: unknown): string | null {
  const result = readText(value);

  return result.length === 0 ? null : result;
}

function safeQuantity(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

/**
 * Resolve the quantity of every material of the selected offer. A material
 * attached to a work derives its quantity from the parent; a standalone
 * material keeps its own quantity. A corrupt norm or an overflow falls back
 * to the stored quantity instead of taking the list down.
 */
export function buildProcurementMaterials(
  sections: readonly ProcurementEstimateSection[],
  variant: BudgetVariant,
  catalog: ReadonlyMap<string, ProcurementCatalogEntry> = new Map(),
): ProcurementMaterial[] {
  const items = sections.flatMap((section) => section.items);
  const byId = new Map(items.map((item) => [item.id, item] as const));
  const quantities = new Map<string, number>();

  for (const item of items) {
    if (item.kind === "material" && item.parentItemId) continue;

    quantities.set(item.id, item.quantityMilli);
  }

  for (const item of items) {
    if (item.kind !== "material" || !item.parentItemId) continue;

    const parent = byId.get(item.parentItemId);
    const parentQuantity = parent
      ? (quantities.get(parent.id) ?? parent.quantityMilli)
      : item.quantityMilli;

    try {
      quantities.set(
        item.id,
        materialQuantityMilli(
          parentQuantity,
          item.normQuantityMilli,
          item.wasteBasisPoints,
        ),
      );
    } catch {
      quantities.set(item.id, item.quantityMilli);
    }
  }

  return items
    .filter(
      (item) => item.kind === "material" && lineAppliesToVariant(item, variant),
    )
    .map((item) => {
      const catalogId = item.materialPriceItemId ?? item.priceItemId ?? null;
      const catalogEntry =
        catalogId === null ? undefined : catalog.get(catalogId);

      return {
        id: item.id,
        name: item.name,
        unit: item.unit,
        category: readText(catalogEntry?.category),
        supplier: readNullableText(catalogEntry?.supplier),
        quantityMilli: quantities.get(item.id) ?? item.quantityMilli,
        costPriceMinor: item.costPriceMinor,
      };
    });
}

/** The owner's saved decision for one material line. */
export type ProcurementSavedState = {
  itemId: string;
  status: string;
  quantityMilli: number | null;
  supplier: string | null;
  note: string;
};

export type ProcurementRow = ProcurementMaterial & {
  /** The quantity the estimate produces right now. */
  derivedQuantityMilli: number;
  /** The quantity the list uses: manual override or derived. */
  quantityMilli: number;
  quantityInput: string;
  quantityOverridden: boolean;
  status: ProcurementStatus;
  statusLabel: string;
  note: string;
  /** The supplier typed on the list; null follows the catalogue. */
  supplierOverride: string | null;
  /** The supplier the row is grouped and purchased under. */
  effectiveSupplier: string | null;
  supplierLabel: string;
  categoryLabel: string;
  /** Quantity × purchase price; never shown to the client. */
  costMinor: number;
  /** What the same quantity costs at the estimate's plan price. */
  planCostMinor: number;
};

/**
 * Apply saved decisions to the live material list. A row without a saved
 * decision is a plain "needed" row, and a saved decision for a line that is
 * no longer a material of this offer is simply not matched.
 */
export function applyProcurementState(
  materials: readonly ProcurementMaterial[],
  states: readonly ProcurementSavedState[],
): ProcurementRow[] {
  const byItem = new Map(states.map((state) => [state.itemId, state] as const));

  return materials.map((material) => {
    const state = byItem.get(material.id);
    const override = state ? safeQuantity(state.quantityMilli) : null;
    const quantityMilli = override ?? material.quantityMilli;
    const supplierOverride = state ? readNullableText(state.supplier) : null;
    const effectiveSupplier = supplierOverride ?? material.supplier;

    return {
      ...material,
      quantityMilli,
      derivedQuantityMilli: material.quantityMilli,
      quantityInput: formatQuantityMilli(quantityMilli),
      quantityOverridden: override !== null,
      status: readProcurementStatus(state?.status),
      statusLabel: procurementStatusLabel(state?.status),
      note: state?.note ?? "",
      supplierOverride,
      effectiveSupplier,
      supplierLabel: effectiveSupplier ?? UNASSIGNED_SUPPLIER,
      categoryLabel: material.category || UNASSIGNED_CATEGORY,
      costMinor: safeLineTotal(quantityMilli, material.costPriceMinor),
      planCostMinor: safeLineTotal(
        material.quantityMilli,
        material.costPriceMinor,
      ),
    };
  });
}

export type ProcurementCategoryGroup = {
  categoryLabel: string;
  rows: ProcurementRow[];
  costMinor: number;
};

export type ProcurementGroup = {
  supplierLabel: string;
  categories: ProcurementCategoryGroup[];
  positions: number;
  costMinor: number;
};

function compareText(left: string, right: string): number {
  if (left === right) return 0;

  return left < right ? -1 : 1;
}

/**
 * Group rows by supplier and then by category. Both levels are sorted
 * alphabetically and rows by name, so the same list prints the same way on
 * every request.
 */
export function groupProcurementRows(
  rows: readonly ProcurementRow[],
): ProcurementGroup[] {
  const suppliers = new Map<string, Map<string, ProcurementRow[]>>();

  for (const row of rows) {
    const categories =
      suppliers.get(row.supplierLabel) ?? new Map<string, ProcurementRow[]>();
    const list = categories.get(row.categoryLabel) ?? [];

    list.push(row);
    categories.set(row.categoryLabel, list);
    suppliers.set(row.supplierLabel, categories);
  }

  return (
    [...suppliers.entries()]
      // oxlint-disable-next-line unicorn/no-array-sort
      .sort(([left], [right]) => compareText(left, right))
      .map(([supplierLabel, categories]) => {
        const categoryGroups = [...categories.entries()]
          // oxlint-disable-next-line unicorn/no-array-sort
          .sort(([left], [right]) => compareText(left, right))
          .map(([categoryLabel, categoryRows]) => ({
            categoryLabel,
            // oxlint-disable-next-line unicorn/no-array-sort
            rows: [...categoryRows].sort(
              (left, right) =>
                compareText(left.name, right.name) ||
                compareText(left.id, right.id),
            ),
            costMinor: categoryRows.reduce(
              (sum, row) => sum + row.costMinor,
              0,
            ),
          }));

        return {
          supplierLabel,
          categories: categoryGroups,
          positions: categoryGroups.reduce(
            (sum, category) => sum + category.rows.length,
            0,
          ),
          costMinor: categoryGroups.reduce(
            (sum, category) => sum + category.costMinor,
            0,
          ),
        };
      })
  );
}

export type ProcurementStatusCounts = Record<ProcurementStatus, number>;

export type ProcurementSummary = {
  positions: number;
  /** What the estimate plans to spend on these materials. */
  planCostMinor: number;
  /** What the list costs at the effective quantities. */
  costMinor: number;
  /** Positive when a manual quantity made the list more expensive. */
  differenceMinor: number;
  counts: ProcurementStatusCounts;
};

export function summarizeProcurement(
  rows: readonly ProcurementRow[],
): ProcurementSummary {
  const counts: ProcurementStatusCounts = {
    needed: 0,
    ordered: 0,
    purchased: 0,
    not_needed: 0,
  };
  let planCostMinor = 0;
  let costMinor = 0;

  for (const row of rows) {
    counts[row.status] += 1;
    planCostMinor += row.planCostMinor;
    costMinor += row.costMinor;
  }

  return {
    positions: rows.length,
    planCostMinor,
    costMinor,
    differenceMinor: costMinor - planCostMinor,
    counts,
  };
}

/** The plain-text list the copy button puts on the clipboard. */
export function procurementCopyText(
  title: string,
  groups: readonly ProcurementGroup[],
): string {
  const lines = [title, ""];

  for (const group of groups) {
    lines.push(group.supplierLabel);

    for (const category of group.categories) {
      for (const row of category.rows) {
        const quantity = row.unit
          ? `${row.quantityInput} ${row.unit}`
          : row.quantityInput;

        lines.push(
          `— ${row.name}: ${quantity}${row.status === "needed" ? "" : " · " + row.statusLabel}`,
        );
      }
    }

    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

export type ProcurementItemInput = {
  status: ProcurementStatus;
  quantityMilli: number | null;
  supplier: string | null;
  note: string;
};

/**
 * Parse one row's decision form. An empty quantity means "follow the
 * estimate"; the status must be one of the four known values.
 */
export function parseProcurementItemInput(
  formData: FormData,
): ParseResult<ProcurementItemInput> {
  const rawStatus = text(formData, "status");

  if (!isProcurementStatus(rawStatus)) {
    return { ok: false, error: "Выберите статус закупки." };
  }

  const rawQuantity = text(formData, "quantity");
  let quantityMilli: number | null = null;

  if (rawQuantity.length > 0) {
    const parsed = parseQuantityMilli(rawQuantity);

    if (parsed === null) {
      return {
        ok: false,
        error: "Количество — число до трёх знаков после запятой, без минуса.",
      };
    }

    quantityMilli = parsed;
  }

  const supplier = text(formData, "supplier");

  if (supplier.length > PROCUREMENT_SUPPLIER_MAX) {
    return {
      ok: false,
      error: `Поставщик не длиннее ${PROCUREMENT_SUPPLIER_MAX} символов.`,
    };
  }

  const note = text(formData, "note");

  if (note.length > PROCUREMENT_NOTE_MAX) {
    return {
      ok: false,
      error: `Заметка не длиннее ${PROCUREMENT_NOTE_MAX} символов.`,
    };
  }

  return {
    ok: true,
    value: {
      status: rawStatus,
      quantityMilli,
      supplier: supplier.length === 0 ? null : supplier,
      note,
    },
  };
}

export type ProcurementOfferInput = {
  supplier: string;
  priceMinor: number;
  note: string;
};

/** Parse one manually entered supplier price. */
export function parseProcurementOfferInput(
  formData: FormData,
): ParseResult<ProcurementOfferInput> {
  const supplier = text(formData, "offerSupplier");

  if (supplier.length === 0) {
    return { ok: false, error: "Укажите поставщика." };
  }

  if (supplier.length > PROCUREMENT_SUPPLIER_MAX) {
    return {
      ok: false,
      error: `Поставщик не длиннее ${PROCUREMENT_SUPPLIER_MAX} символов.`,
    };
  }

  const priceMinor = parseRubMinor(text(formData, "offerPrice"));

  if (priceMinor === null || priceMinor <= 0) {
    return { ok: false, error: "Укажите цену больше нуля." };
  }

  const note = text(formData, "offerNote");

  if (note.length > PROCUREMENT_OFFER_NOTE_MAX) {
    return {
      ok: false,
      error: `Комментарий не длиннее ${PROCUREMENT_OFFER_NOTE_MAX} символов.`,
    };
  }

  return { ok: true, value: { supplier, priceMinor, note } };
}

export type ProcurementOffer = {
  supplier: string;
  priceMinor: number;
  note: string;
};

/**
 * Order manual offers by price. The cheapest one is what the page marks as
 * the best price; equal prices keep a stable supplier order.
 */
export function sortProcurementOffers<T extends ProcurementOffer>(
  offers: readonly T[],
): T[] {
  // oxlint-disable-next-line unicorn/no-array-sort
  return [...offers].sort(
    (left, right) =>
      left.priceMinor - right.priceMinor ||
      compareText(left.supplier, right.supplier),
  );
}
