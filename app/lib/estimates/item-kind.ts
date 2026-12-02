/**
 * The three kinds of an estimate line.
 *
 * A work and a free line are priced by their own quantity and unit price. A
 * material can be attached to a work, in which case its quantity is derived
 * from the work; without a parent it is priced like a free line. The stored
 * column is free text, so an unknown value reads as a work instead of breaking
 * an old estimate.
 */

export const ESTIMATE_ITEM_KINDS = ["work", "material", "free"] as const;

export type EstimateItemKind = (typeof ESTIMATE_ITEM_KINDS)[number];

export const ESTIMATE_ITEM_KIND_LABELS: Record<EstimateItemKind, string> = {
  work: "Работа",
  material: "Материал",
  free: "Строка",
};

export function isEstimateItemKind(value: unknown): value is EstimateItemKind {
  return value === "work" || value === "material" || value === "free";
}

/** A stored kind, with an unknown or missing value read as a legacy work. */
export function readEstimateItemKind(value: unknown): EstimateItemKind {
  return isEstimateItemKind(value) ? value : "work";
}

export function estimateItemKindLabel(value: unknown): string {
  return ESTIMATE_ITEM_KIND_LABELS[readEstimateItemKind(value)];
}
