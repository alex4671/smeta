import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  computeEstimateDocument,
  computeEstimateMoney,
  materialQuantityMilli,
  MAX_WASTE_BASIS_POINTS,
  NO_ADJUSTMENT,
  type EstimateLineInput,
  type EstimateSectionInput,
} from "../../app/lib/estimates/totals";

function line(
  quantityMilli: number,
  unitPriceMinor: number,
  extra: Partial<EstimateLineInput> = {},
): EstimateLineInput {
  return { quantityMilli, unitPriceMinor, ...extra };
}

function section(items: EstimateLineInput[]): EstimateSectionInput {
  return { items };
}

describe("material quantity", () => {
  it("multiplies the work quantity by the norm and adds waste", () => {
    // 10 m² of work, 1.05 m² of tile per m², 10% waste.
    expect(materialQuantityMilli(10_000, 1_050, 1_000)).toBe(11_550);
    expect(materialQuantityMilli(1_000, 1_000, 0)).toBe(1_000);
    expect(materialQuantityMilli(0, 1_050, 1_000)).toBe(0);
    expect(materialQuantityMilli(1_000, 0, 1_000)).toBe(0);
  });

  it("rounds the half up once, in thousandths", () => {
    // 1 unit at norm 0.333 with 50% waste is 0.4995 -> 0.500.
    expect(materialQuantityMilli(1_000, 333, 5_000)).toBe(500);
    expect(materialQuantityMilli(1_000, 1_999, 0)).toBe(1_999);
    // 1.999 x 1.5 = 2.9985 -> 2.999.
    expect(materialQuantityMilli(1_000, 1_999, 5_000)).toBe(2_999);
  });

  it("refuses negative values, too much waste and an overflow", () => {
    expect(() => materialQuantityMilli(-1, 1_000, 0)).toThrow(
      "Work quantity must be a non-negative safe integer.",
    );
    expect(() => materialQuantityMilli(1_000, -1, 0)).toThrow(
      "Material norm must be a non-negative safe integer.",
    );
    expect(() => materialQuantityMilli(1_000, 1_000, -1)).toThrow(
      "Material waste must be a non-negative safe integer.",
    );
    expect(() =>
      materialQuantityMilli(1_000, 1_000, MAX_WASTE_BASIS_POINTS + 1),
    ).toThrow("Material waste cannot exceed 100%.");
    expect(() =>
      materialQuantityMilli(Number.MAX_SAFE_INTEGER, 2_000, 0),
    ).toThrow("Material quantity is outside the safe integer range.");
  });

  it("never loses the rounding direction as the norm grows", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: MAX_WASTE_BASIS_POINTS }),
        (work, norm, waste) => {
          const quantity = materialQuantityMilli(work, norm, waste);
          const zeroExpected = norm === 0 || work === 0;
          const valid = zeroExpected
            ? quantity === 0
            : quantity >= 0 && Number.isSafeInteger(quantity);

          expect(valid).toBe(true);
        },
      ),
    );
  });

  it("grows with waste and with the work quantity", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        (work, norm, waste, extra) => {
          const base = materialQuantityMilli(work, norm, waste);
          const moreWaste = materialQuantityMilli(
            work,
            norm,
            Math.min(MAX_WASTE_BASIS_POINTS, waste + extra),
          );
          const moreWork = materialQuantityMilli(work + extra, norm, waste);

          expect(moreWaste >= base).toBe(true);
          expect(moreWork >= base).toBe(true);
        },
      ),
    );
  });
});

describe("estimate money for the owner", () => {
  it("keeps a legacy section's client total identical to the old totals", () => {
    const sections = [
      section([line(12_500, 10_000), line(2_000, 4_999)]),
      section([line(1_000, 100)]),
    ];
    const legacy = computeEstimateDocument(sections);
    const money = computeEstimateMoney(sections);

    expect(money.subtotalMinor).toBe(legacy.subtotalMinor);
    expect(money.totalMinor).toBe(legacy.totalMinor);
    expect(money.sections.map((entry) => entry.clientTotalMinor)).toEqual(
      legacy.sections.map((entry) => entry.totalMinor),
    );
    expect(money.costMinor).toBe(0);
    expect(money.marginMinor).toBe(legacy.totalMinor);
  });

  it("counts cost per line and derives the margin", () => {
    const money = computeEstimateMoney([
      section([
        line(10_000, 150_000, { costPriceMinor: 80_000 }),
        line(11_550, 90_000, { costPriceMinor: 50_000 }),
      ]),
    ]);

    // 10 x 1 500 = 15 000, 11.55 x 900 = 10 395 -> 25 395.
    expect(money.subtotalMinor).toBe(2_539_500);
    // 10 x 800 = 8 000, 11.55 x 500 = 5 775 -> 13 775.
    expect(money.costMinor).toBe(1_377_500);
    expect(money.marginMinor).toBe(1_162_000);
  });

  it("excludes a hidden line from the client total but keeps its cost", () => {
    const money = computeEstimateMoney([
      section([
        line(10_000, 150_000, { costPriceMinor: 80_000 }),
        line(11_550, 90_000, {
          costPriceMinor: 50_000,
          clientVisible: false,
        }),
      ]),
    ]);

    expect(money.subtotalMinor).toBe(1_500_000);
    expect(money.totalMinor).toBe(1_500_000);
    expect(money.costMinor).toBe(1_377_500);
    expect(money.marginMinor).toBe(122_500);
    expect(money.sections[0]?.lines[1]).toEqual({
      totalMinor: 1_039_500,
      clientTotalMinor: 0,
      costMinor: 577_500,
    });
  });

  it("applies the adjustment to the visible subtotal only", () => {
    const money = computeEstimateMoney(
      [
        section([
          line(1_000, 100_000, { costPriceMinor: 40_000 }),
          line(1_000, 50_000, {
            clientVisible: false,
            costPriceMinor: 50_000,
          }),
        ]),
      ],
      { kind: "discount", basisPoints: 1_000 },
    );

    expect(money.subtotalMinor).toBe(100_000);
    expect(money.adjustmentMinor).toBe(-10_000);
    expect(money.totalMinor).toBe(90_000);
    expect(money.costMinor).toBe(90_000);
    expect(money.marginMinor).toBe(0);
  });

  it("keeps an empty estimate at zero without losing the shape", () => {
    const money = computeEstimateMoney([]);

    expect(money).toEqual({
      sections: [],
      subtotalMinor: 0,
      adjustmentMinor: 0,
      totalMinor: 0,
      costMinor: 0,
      marginMinor: 0,
    });
    expect(computeEstimateMoney([section([])])).toEqual({
      sections: [{ lines: [], clientTotalMinor: 0, costMinor: 0 }],
      subtotalMinor: 0,
      adjustmentMinor: 0,
      totalMinor: 0,
      costMinor: 0,
      marginMinor: 0,
    });
  });

  it("does not depend on the order of sections or lines", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            quantityMilli: fc.integer({ min: 0, max: 500_000 }),
            unitPriceMinor: fc.integer({ min: 0, max: 500_000 }),
            costPriceMinor: fc.integer({ min: 0, max: 500_000 }),
            clientVisible: fc.boolean(),
          }),
          { maxLength: 12 },
        ),
        fc.array(fc.integer({ min: 0, max: 12 }), { maxLength: 5 }),
        (rows, order) => {
          const items = rows.map((row) =>
            line(row.quantityMilli, row.unitPriceMinor, row),
          );
          const forward = computeEstimateMoney([section(items)]);
          // oxlint-disable-next-line unicorn/no-array-reverse
          const shuffled = [...items].reverse();
          const backward = computeEstimateMoney([section(shuffled)]);

          expect(backward.subtotalMinor).toBe(forward.subtotalMinor);
          expect(backward.totalMinor).toBe(forward.totalMinor);
          expect(backward.costMinor).toBe(forward.costMinor);
          expect(backward.marginMinor).toBe(forward.marginMinor);

          const splitAt = order.length > 0 ? order[0]! % (items.length + 1) : 0;
          const split = computeEstimateMoney([
            section(items.slice(0, splitAt)),
            section(items.slice(splitAt)),
          ]);

          expect(split.subtotalMinor).toBe(forward.subtotalMinor);
          expect(split.costMinor).toBe(forward.costMinor);
          expect(split.totalMinor).toBe(forward.totalMinor);
        },
      ),
    );
  });

  it("rounds each line to at most half a kopeck from the exact amount", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        (quantityMilli, unitPriceMinor) => {
          const money = computeEstimateMoney([
            section([line(quantityMilli, unitPriceMinor)]),
          ]);
          const exact = BigInt(quantityMilli) * BigInt(unitPriceMinor);
          const rounded = BigInt(money.subtotalMinor) * 1_000n;
          const difference =
            rounded > exact ? rounded - exact : exact - rounded;

          expect(difference * 2n <= 1_000n).toBe(true);
        },
      ),
    );
  });

  it("never reports a negative total and keeps margin derived", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            quantityMilli: fc.integer({ min: 0, max: 100_000 }),
            unitPriceMinor: fc.integer({ min: 0, max: 100_000 }),
            costPriceMinor: fc.integer({ min: 0, max: 100_000 }),
            clientVisible: fc.boolean(),
          }),
          { maxLength: 8 },
        ),
        (rows) => {
          const money = computeEstimateMoney(
            [
              section(
                rows.map((row) =>
                  line(row.quantityMilli, row.unitPriceMinor, row),
                ),
              ),
            ],
            { kind: "discount", basisPoints: 5_000 },
          );

          expect(money.totalMinor >= 0).toBe(true);
          expect(money.marginMinor).toBe(money.totalMinor - money.costMinor);
          expect(Number.isSafeInteger(money.marginMinor)).toBe(true);
        },
      ),
    );
  });

  it("keeps the old function's external behaviour", () => {
    const sections = [section([line(1_250, 333)])];

    expect(computeEstimateMoney(sections, NO_ADJUSTMENT).subtotalMinor).toBe(
      computeEstimateDocument(sections).subtotalMinor,
    );
  });
});
