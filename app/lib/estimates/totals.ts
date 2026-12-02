/**
 * Pure estimate arithmetic. This module has no database, no config and no
 * `.server` suffix, so a unit test and the route loader compute the same
 * numbers.
 *
 * A quantity is integer thousandths and a unit price is integer kopeck. A line
 * is rounded to the kopeck once, when it is computed; section and document
 * totals are then plain sums of those rounded lines.
 */

const QUANTITY_SCALE = 1000;

export type EstimateLineInput = {
  quantityMilli: number;
  unitPriceMinor: number;
};

export type EstimateSectionInput = {
  items: readonly EstimateLineInput[];
};

export type EstimateSectionTotals = {
  /** One total per item, in the order the items were given. */
  lineTotalsMinor: number[];
  totalMinor: number;
};

export type EstimateTotals = {
  sections: EstimateSectionTotals[];
  totalMinor: number;
};

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative safe integer.`);
  }
}

/**
 * A line total in kopeck. 12.5 units at 100 ₽ is 125000 kopeck; a fractional
 * kopeck is rounded half up so the same stored row always displays the same
 * amount.
 */
export function lineTotalMinor(
  quantityMilli: number,
  unitPriceMinor: number,
): number {
  assertNonNegativeInteger(quantityMilli, "Quantity");
  assertNonNegativeInteger(unitPriceMinor, "Unit price");

  const total = Math.round((quantityMilli * unitPriceMinor) / QUANTITY_SCALE);

  if (!Number.isSafeInteger(total)) {
    throw new Error("Line total is outside the safe integer range.");
  }

  return total;
}

/**
 * Totals for the whole estimate. Empty input is a real estimate with a zero
 * total, and an empty section contributes zero rather than being dropped.
 */
export function computeEstimate(
  sections: readonly EstimateSectionInput[],
): EstimateTotals {
  let totalMinor = 0;
  const sectionTotals = sections.map((section) => {
    const lineTotalsMinor = section.items.map((item) =>
      lineTotalMinor(item.quantityMilli, item.unitPriceMinor),
    );
    const sectionTotal = lineTotalsMinor.reduce(
      (sum, lineTotal) => sum + lineTotal,
      0,
    );

    totalMinor += sectionTotal;

    return { lineTotalsMinor, totalMinor: sectionTotal };
  });

  return { sections: sectionTotals, totalMinor };
}
