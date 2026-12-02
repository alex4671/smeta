/**
 * Pure estimate arithmetic. This module has no database, no config and no
 * `.server` suffix, so a unit test, the route loader and the browser all
 * compute the same numbers.
 *
 * A quantity is integer thousandths and a unit price is integer kopeck. A line
 * is rounded to the kopeck once, when it is computed; section and document
 * totals are then plain sums of those rounded lines. The one document-level
 * discount or markup is applied to the subtotal once, also rounded half up.
 *
 * Multiplication goes through `BigInt`, because thousandths times kopeck can
 * exceed the safe integer range long before either factor does. Every result
 * that leaves this module is checked to be a safe integer.
 */

const QUANTITY_SCALE = 1_000n;
const ADJUSTMENT_SCALE = 10_000n;

/** A discount is 0–100%, a markup 0–1000%. Both are stored in basis points. */
export const MAX_DISCOUNT_BASIS_POINTS = 10_000;
export const MAX_MARKUP_BASIS_POINTS = 100_000;

export type AdjustmentKind = "none" | "discount" | "markup";

export type EstimateAdjustment = {
  kind: AdjustmentKind;
  basisPoints: number;
};

export const NO_ADJUSTMENT: EstimateAdjustment = {
  kind: "none",
  basisPoints: 0,
};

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

export type EstimateDocumentTotals = {
  sections: EstimateSectionTotals[];
  subtotalMinor: number;
  /** Signed: negative for a discount, positive for a markup. */
  adjustmentMinor: number;
  totalMinor: number;
};

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative safe integer.`);
  }
}

function safeNumber(value: bigint, name: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${name} is outside the safe integer range.`);
  }

  return Number(value);
}

/** Half-up division for non-negative integers: 499n/1000n → 0, 500n/1000n → 1. */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) {
    throw new Error("Half-up rounding needs a non-negative numerator.");
  }

  return (numerator + denominator / 2n) / denominator;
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

  const total = roundHalfUp(
    BigInt(quantityMilli) * BigInt(unitPriceMinor),
    QUANTITY_SCALE,
  );

  return safeNumber(total, "Line total");
}

function adjustmentDivisor(adjustment: EstimateAdjustment): number {
  assertNonNegativeInteger(adjustment.basisPoints, "Adjustment");

  switch (adjustment.kind) {
    case "none":
      if (adjustment.basisPoints !== 0) {
        throw new Error("No adjustment must have zero basis points.");
      }
      return 0;
    case "discount":
      if (adjustment.basisPoints > MAX_DISCOUNT_BASIS_POINTS) {
        throw new Error("A discount cannot exceed 100%.");
      }
      return adjustment.basisPoints;
    case "markup":
      if (adjustment.basisPoints > MAX_MARKUP_BASIS_POINTS) {
        throw new Error("A markup cannot exceed 1000%.");
      }
      return adjustment.basisPoints;
    default:
      throw new Error("Unknown adjustment kind.");
  }
}

/**
 * The signed kopeck amount an adjustment adds to the subtotal. It is rounded
 * once, from the subtotal, rather than per line or per section.
 */
export function adjustmentAmountMinor(
  subtotalMinor: number,
  adjustment: EstimateAdjustment,
): number {
  assertNonNegativeInteger(subtotalMinor, "Subtotal");

  const basisPoints = adjustmentDivisor(adjustment);

  if (adjustment.kind === "none" || basisPoints === 0) return 0;

  const amount = safeNumber(
    roundHalfUp(BigInt(subtotalMinor) * BigInt(basisPoints), ADJUSTMENT_SCALE),
    "Adjustment amount",
  );

  if (amount === 0) return 0;

  return adjustment.kind === "discount" ? -amount : amount;
}

function computeSections(
  sections: readonly EstimateSectionInput[],
): EstimateSectionTotals[] {
  return sections.map((section) => {
    const lineTotalsMinor = section.items.map((item) =>
      lineTotalMinor(item.quantityMilli, item.unitPriceMinor),
    );
    const sectionTotal = lineTotalsMinor.reduce(
      (sum, lineTotal) => sum + lineTotal,
      0,
    );

    return { lineTotalsMinor, totalMinor: sectionTotal };
  });
}

/**
 * Totals for the whole estimate without an adjustment. Kept as the small
 * ticket 01 shape: an empty input is a real estimate with a zero total, and an
 * empty section contributes zero rather than being dropped.
 */
export function computeEstimate(
  sections: readonly EstimateSectionInput[],
): EstimateTotals {
  const sectionTotals = computeSections(sections);

  return {
    sections: sectionTotals,
    totalMinor: sectionTotals.reduce(
      (sum, section) => sum + section.totalMinor,
      0,
    ),
  };
}

/**
 * The complete document totals: sections, subtotal, the signed adjustment and
 * the final total. The total never goes negative; the valid ranges above make
 * that impossible, and the clamp keeps the invariant explicit.
 */
export function computeEstimateDocument(
  sections: readonly EstimateSectionInput[],
  adjustment: EstimateAdjustment = NO_ADJUSTMENT,
): EstimateDocumentTotals {
  const sectionTotals = computeSections(sections);
  const subtotalMinor = sectionTotals.reduce(
    (sum, section) => sum + section.totalMinor,
    0,
  );

  // Validate before returning, including when the subtotal is zero.
  const adjustmentMinor = adjustmentAmountMinor(subtotalMinor, adjustment);
  const totalMinor = Math.max(0, subtotalMinor + adjustmentMinor);

  return {
    sections: sectionTotals,
    subtotalMinor,
    adjustmentMinor,
    totalMinor,
  };
}
