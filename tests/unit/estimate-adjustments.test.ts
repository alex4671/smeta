import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  computeEstimate,
  computeEstimateDocument,
  lineTotalMinor,
} from "../../app/lib/estimates/totals";

const line = (quantityMilli: number, unitPriceMinor: number) => ({
  quantityMilli,
  unitPriceMinor,
});

const NO_ADJUSTMENT = { kind: "none", basisPoints: 0 } as const;

describe("line rounding", () => {
  it("rounds half up at the kopeck, not by binary float", () => {
    expect(lineTotalMinor(500, 1)).toBe(1);
    expect(lineTotalMinor(499, 1)).toBe(0);
    expect(lineTotalMinor(1_500, 333)).toBe(500);
    expect(lineTotalMinor(1_499, 333)).toBe(499);
  });

  it("rejects negative, fractional and unsafe inputs", () => {
    expect(() => lineTotalMinor(-1, 100)).toThrow(
      "Quantity must be a non-negative safe integer.",
    );
    expect(() => lineTotalMinor(1.5, 100)).toThrow(
      "Quantity must be a non-negative safe integer.",
    );
    expect(() => lineTotalMinor(1, Number.MAX_SAFE_INTEGER + 1)).toThrow(
      "Unit price must be a non-negative safe integer.",
    );
    expect(() =>
      lineTotalMinor(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
    ).toThrow("Line total is outside the safe integer range.");
  });
});

describe("document totals", () => {
  const sections = [
    {
      items: [line(1_000, 10_000), line(2_000, 5_000)],
    },
  ];

  it("keeps the ticket 01 shape when there is no adjustment", () => {
    expect(computeEstimate(sections)).toEqual({
      sections: [{ lineTotalsMinor: [10_000, 10_000], totalMinor: 20_000 }],
      totalMinor: 20_000,
    });
  });

  it("adds a section and document subtotal", () => {
    expect(computeEstimateDocument(sections, NO_ADJUSTMENT)).toEqual({
      sections: [{ lineTotalsMinor: [10_000, 10_000], totalMinor: 20_000 }],
      subtotalMinor: 20_000,
      adjustmentMinor: 0,
      totalMinor: 20_000,
    });
  });

  it("applies a discount once to the subtotal", () => {
    expect(
      computeEstimateDocument(sections, {
        kind: "discount",
        basisPoints: 1_000,
      }),
    ).toMatchObject({
      subtotalMinor: 20_000,
      adjustmentMinor: -2_000,
      totalMinor: 18_000,
    });
  });

  it("applies a markup once to the subtotal", () => {
    expect(
      computeEstimateDocument(sections, { kind: "markup", basisPoints: 2_500 }),
    ).toMatchObject({
      subtotalMinor: 20_000,
      adjustmentMinor: 5_000,
      totalMinor: 25_000,
    });
  });

  it("rounds the adjustment to the kopeck half up", () => {
    expect(
      computeEstimateDocument([{ items: [line(1_000, 33_335)] }], {
        kind: "discount",
        basisPoints: 1_000,
      }),
    ).toMatchObject({
      subtotalMinor: 33_335,
      adjustmentMinor: -3_334,
      totalMinor: 30_001,
    });
  });

  it("never lets a full discount make the total negative", () => {
    expect(
      computeEstimateDocument(sections, {
        kind: "discount",
        basisPoints: 10_000,
      }),
    ).toMatchObject({ adjustmentMinor: -20_000, totalMinor: 0 });
  });

  it("supports a markup up to one thousand percent", () => {
    expect(
      computeEstimateDocument(sections, {
        kind: "markup",
        basisPoints: 100_000,
      }),
    ).toMatchObject({ adjustmentMinor: 200_000, totalMinor: 220_000 });
  });

  it("keeps an empty estimate at zero under any adjustment", () => {
    expect(
      computeEstimateDocument([], { kind: "discount", basisPoints: 5_000 }),
    ).toEqual({
      sections: [],
      subtotalMinor: 0,
      adjustmentMinor: 0,
      totalMinor: 0,
    });
    expect(
      computeEstimateDocument([{ items: [] }], {
        kind: "markup",
        basisPoints: 5_000,
      }),
    ).toMatchObject({ subtotalMinor: 0, adjustmentMinor: 0, totalMinor: 0 });
  });

  it("rejects an adjustment outside the allowed range", () => {
    expect(() =>
      computeEstimateDocument(sections, {
        kind: "discount",
        basisPoints: 10_001,
      }),
    ).toThrow("A discount cannot exceed 100%.");
    expect(() =>
      computeEstimateDocument(sections, {
        kind: "markup",
        basisPoints: 100_001,
      }),
    ).toThrow("A markup cannot exceed 1000%.");
    expect(() =>
      computeEstimateDocument(sections, { kind: "none", basisPoints: 1 }),
    ).toThrow("No adjustment must have zero basis points.");
    expect(() =>
      computeEstimateDocument(sections, {
        kind: "discount",
        basisPoints: -1,
      }),
    ).toThrow("Adjustment must be a non-negative safe integer.");
  });
});

describe("document total properties", () => {
  const lineArb = fc.record({
    quantityMilli: fc.integer({ min: 0, max: 1_000_000 }),
    unitPriceMinor: fc.integer({ min: 0, max: 10_000_000 }),
  });

  const sectionsArb = fc.array(fc.record({ items: fc.array(lineArb) }), {
    maxLength: 5,
  });

  it("does not depend on item or section order", () => {
    fc.assert(
      fc.property(sectionsArb, (sections) => {
        const expected = computeEstimateDocument(sections, NO_ADJUSTMENT);

        // oxlint-disable-next-line unicorn/no-array-reverse
        const shuffledItems = [...sections].reverse().map((section) => ({
          // oxlint-disable-next-line unicorn/no-array-reverse
          items: [...section.items].reverse(),
        }));
        const actual = computeEstimateDocument(shuffledItems, NO_ADJUSTMENT);

        expect(actual.subtotalMinor).toBe(expected.subtotalMinor);
        expect(actual.totalMinor).toBe(expected.totalMinor);
        /* oxlint-disable unicorn/no-array-sort */
        const actualTotals = actual.sections
          .map((section) => section.totalMinor)
          .sort((a, b) => a - b);
        const expectedTotals = expected.sections
          .map((section) => section.totalMinor)
          .sort((a, b) => a - b);
        /* oxlint-enable unicorn/no-array-sort */

        expect(actualTotals).toEqual(expectedTotals);
      }),
      { numRuns: 100 },
    );
  });

  it("is zero when every line has a zero quantity or price", () => {
    fc.assert(
      fc.property(sectionsArb, (sections) => {
        const zeroed = sections.map((section) => ({
          items: section.items.map((item, index) =>
            index % 2 === 0
              ? { ...item, quantityMilli: 0 }
              : { ...item, unitPriceMinor: 0 },
          ),
        }));

        expect(computeEstimateDocument(zeroed, NO_ADJUSTMENT).totalMinor).toBe(
          0,
        );
      }),
      { numRuns: 50 },
    );
  });

  it("rounds deterministically and stays within the mathematical bounds", () => {
    fc.assert(
      fc.property(lineArb, (item) => {
        const exact = item.quantityMilli * item.unitPriceMinor;
        const rounded = lineTotalMinor(item.quantityMilli, item.unitPriceMinor);

        expect(rounded).toBe(
          lineTotalMinor(item.quantityMilli, item.unitPriceMinor),
        );
        expect(rounded).toBeGreaterThanOrEqual(Math.floor(exact / 1000));
        expect(rounded).toBeLessThanOrEqual(Math.ceil(exact / 1000));
      }),
      { numRuns: 200 },
    );
  });

  it("keeps a discount between zero and the subtotal, and a markup above it", () => {
    fc.assert(
      fc.property(
        sectionsArb,
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        (sections, discountBp, markupBp) => {
          const discounted = computeEstimateDocument(sections, {
            kind: "discount",
            basisPoints: discountBp,
          });
          const markedUp = computeEstimateDocument(sections, {
            kind: "markup",
            basisPoints: markupBp,
          });

          expect(discounted.totalMinor).toBeGreaterThanOrEqual(0);
          expect(discounted.totalMinor).toBeLessThanOrEqual(
            discounted.subtotalMinor,
          );
          expect(markedUp.totalMinor).toBeGreaterThanOrEqual(
            markedUp.subtotalMinor,
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});
