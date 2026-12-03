/**
 * Budget variants: pure rules for the three offers over one set of works.
 *
 * A variant is not a copy of the estimate. Works are common to every offer; a
 * material or a free line carries an optional group — standard, comfort or
 * premium — and a line without a group is common and belongs to every variant.
 * Switching the active variant therefore selects a different set of material
 * and free lines, then runs the same totals module over the result. There is
 * one estimate and one arithmetic path; the variants only decide which lines
 * take part.
 *
 * The group is stored on the line as snapshot data, next to its own price, so
 * editing the catalogue later never rewrites a saved offer. The active variant
 * is stored on the estimate because it is the offer the customer is looking at
 * right now, not a property of a line.
 */
import {
  computeEstimateMoney,
  type EstimateAdjustment,
  type EstimateLineInput,
  type EstimateMoney,
} from "./totals";

export const BUDGET_VARIANTS = ["standard", "comfort", "premium"] as const;

export type BudgetVariant = (typeof BUDGET_VARIANTS)[number];

export const BUDGET_VARIANT_LABELS: Record<BudgetVariant, string> = {
  standard: "Стандарт",
  comfort: "Комфорт",
  premium: "Премиум",
};

export const DEFAULT_BUDGET_VARIANT: BudgetVariant = "standard";

/** The stored value is free text, so an unknown variant reads as standard. */
export function isBudgetVariant(value: unknown): value is BudgetVariant {
  return (
    typeof value === "string" &&
    (BUDGET_VARIANTS as readonly string[]).includes(value)
  );
}

export function readBudgetVariant(value: unknown): BudgetVariant {
  return isBudgetVariant(value) ? value : DEFAULT_BUDGET_VARIANT;
}

export function budgetVariantLabel(value: unknown): string {
  return BUDGET_VARIANT_LABELS[readBudgetVariant(value)];
}

/** A line without a group is common; an unknown stored value is common too. */
export function readVariantGroup(value: unknown): BudgetVariant | null {
  return isBudgetVariant(value) ? value : null;
}

export function variantGroupLabel(value: unknown): string {
  const group = readVariantGroup(value);

  return group === null ? "Общий" : BUDGET_VARIANT_LABELS[group];
}

/**
 * A work is always in the offer. A material or free line takes part when it
 * has no group (common) or when its group is the active one. A legacy line
 * without a kind is a work, exactly as the rest of the estimate domain reads
 * it.
 */
export function lineAppliesToVariant(
  line: { kind?: string | null; variantGroup?: string | null },
  variant: BudgetVariant,
): boolean {
  if (line.kind !== "material" && line.kind !== "free") return true;

  const group = readVariantGroup(line.variantGroup);

  return group === null || group === variant;
}

export type VariantLine = {
  kind?: string | null;
  variantGroup?: string | null;
};

export type VariantSectionInput<T extends VariantLine> = {
  items: readonly T[];
};

/** The lines of one offer, in their original order, without mutating input. */
export function selectVariantItems<T extends VariantLine>(
  items: readonly T[],
  variant: BudgetVariant,
): T[] {
  return items.filter((item) => lineAppliesToVariant(item, variant));
}

export function selectVariantSections<T extends VariantLine>(
  sections: readonly VariantSectionInput<T>[],
  variant: BudgetVariant,
): { items: T[] }[] {
  return sections.map((section) => ({
    items: selectVariantItems(section.items, variant),
  }));
}

export type VariantMoneyMap = Record<BudgetVariant, EstimateMoney>;

export type VariantTotals = Pick<
  EstimateMoney,
  | "subtotalMinor"
  | "adjustmentMinor"
  | "totalMinor"
  | "costMinor"
  | "marginMinor"
>;

export type VariantTotalsMap = Record<BudgetVariant, VariantTotals>;

/** The compact side-by-side figures, without the per-section detail. */
export function variantTotalsFromMoney(
  money: VariantMoneyMap,
): VariantTotalsMap {
  const result = {} as VariantTotalsMap;

  for (const variant of BUDGET_VARIANTS) {
    const entry = money[variant];

    result[variant] = {
      subtotalMinor: entry.subtotalMinor,
      adjustmentMinor: entry.adjustmentMinor,
      totalMinor: entry.totalMinor,
      costMinor: entry.costMinor,
      marginMinor: entry.marginMinor,
    };
  }

  return result;
}

export type MoneyLineInput = EstimateLineInput & VariantLine;

/**
 * The owner's full money picture for every variant, computed from the same
 * lines. The editor renders these side by side; selecting a variant is then a
 * lookup, never a second calculation.
 */
export function computeVariantMoney(
  sections: readonly VariantSectionInput<MoneyLineInput>[],
  adjustment: EstimateAdjustment,
): VariantMoneyMap {
  const result = {} as VariantMoneyMap;

  for (const variant of BUDGET_VARIANTS) {
    result[variant] = computeEstimateMoney(
      selectVariantSections(sections, variant).map((section) => ({
        items: section.items.map((item) => ({
          quantityMilli: item.quantityMilli,
          unitPriceMinor: item.unitPriceMinor,
          costPriceMinor: item.costPriceMinor,
          clientVisible: item.clientVisible,
        })),
      })),
      adjustment,
    );
  }

  return result;
}
