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
const WASTE_SCALE = 10_000n;

/** A discount is 0–100%, a markup 0–1000%. Both are stored in basis points. */
export const MAX_DISCOUNT_BASIS_POINTS = 10_000;
export const MAX_MARKUP_BASIS_POINTS = 100_000;
/** Waste above 100% of the material is a typo, not a norm. */
export const MAX_WASTE_BASIS_POINTS = 10_000;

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
  /**
   * What the contractor paid per unit, in kopeck. Omitted means zero: a
   * legacy line has no cost and its margin equals its price.
   */
  costPriceMinor?: number;
  /**
   * Omitted means visible. A hidden line adds nothing to the customer's
   * total but stays in the internal cost.
   */
  clientVisible?: boolean;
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

function safeSum(values: readonly number[], name: string): number {
  let total = 0n;

  for (const value of values) {
    assertNonNegativeInteger(value, name);
    total += BigInt(value);
  }

  return safeNumber(total, name);
}

/**
 * The amount of material a work consumes: the work quantity times the norm
 * per unit, increased by waste. 10 m² of work, a norm of 1.05 and 10% waste
 * need 11.55 m² of material.
 *
 * The product is computed in BigInt and rounded half up once, in thousandths,
 * so the stored row and the printed page agree. The result stays a safe
 * integer.
 */
export function materialQuantityMilli(
  workQuantityMilli: number,
  normQuantityMilli: number,
  wasteBasisPoints: number,
): number {
  assertNonNegativeInteger(workQuantityMilli, "Work quantity");
  assertNonNegativeInteger(normQuantityMilli, "Material norm");
  assertNonNegativeInteger(wasteBasisPoints, "Material waste");

  if (wasteBasisPoints > MAX_WASTE_BASIS_POINTS) {
    throw new Error("Material waste cannot exceed 100%.");
  }

  if (workQuantityMilli === 0 || normQuantityMilli === 0) return 0;

  const numerator =
    BigInt(workQuantityMilli) *
    BigInt(normQuantityMilli) *
    (WASTE_SCALE + BigInt(wasteBasisPoints));
  const denominator = QUANTITY_SCALE * WASTE_SCALE;

  return safeNumber(roundHalfUp(numerator, denominator), "Material quantity");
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

/** One line with both the customer's and the contractor's view of it. */
export type EstimateLineMoney = {
  /** The line's own price × quantity, whether or not it is visible. */
  totalMinor: number;
  /** What the line adds to the customer's document: zero when hidden. */
  clientTotalMinor: number;
  /** The contractor's purchase cost for the same quantity. */
  costMinor: number;
};

export type EstimateSectionMoney = {
  lines: EstimateLineMoney[];
  clientTotalMinor: number;
  costMinor: number;
};

/**
 * The owner's full money picture. The client side follows the existing
 * document rules: every visible line is rounded once, the document adjustment
 * is applied once to the visible subtotal, and the total never goes negative.
 * The internal cost is a parallel sum over every line, hidden or not, and the
 * margin is the difference — derived, never stored.
 *
 * A hidden line is not charged to the customer, so it is absent from
 * `subtotalMinor`; it still contributes to `costMinor`, which is exactly how a
 * material included in a work price looks.
 */
export type EstimateMoney = {
  sections: EstimateSectionMoney[];
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
  costMinor: number;
  marginMinor: number;
};

export function computeEstimateMoney(
  sections: readonly EstimateSectionInput[],
  adjustment: EstimateAdjustment = NO_ADJUSTMENT,
): EstimateMoney {
  const sectionMoney = sections.map<EstimateSectionMoney>((section) => {
    const lines = section.items.map<EstimateLineMoney>((item) => {
      const totalMinor = lineTotalMinor(
        item.quantityMilli,
        item.unitPriceMinor,
      );
      const costMinor = lineTotalMinor(
        item.quantityMilli,
        item.costPriceMinor ?? 0,
      );

      return {
        totalMinor,
        clientTotalMinor: item.clientVisible === false ? 0 : totalMinor,
        costMinor,
      };
    });

    return {
      lines,
      clientTotalMinor: safeSum(
        lines.map((line) => line.clientTotalMinor),
        "Section client total",
      ),
      costMinor: safeSum(
        lines.map((line) => line.costMinor),
        "Section cost",
      ),
    };
  });

  const subtotalMinor = safeSum(
    sectionMoney.map((section) => section.clientTotalMinor),
    "Subtotal",
  );
  const adjustmentMinor = adjustmentAmountMinor(subtotalMinor, adjustment);
  const totalMinor = Math.max(0, subtotalMinor + adjustmentMinor);
  const costMinor = safeSum(
    sectionMoney.map((section) => section.costMinor),
    "Cost",
  );
  const marginMinor = totalMinor - costMinor;

  if (!Number.isSafeInteger(marginMinor)) {
    throw new Error("Margin is outside the safe integer range.");
  }

  return {
    sections: sectionMoney,
    subtotalMinor,
    adjustmentMinor,
    totalMinor,
    costMinor,
    marginMinor,
  };
}
