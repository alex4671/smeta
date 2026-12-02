import { describe, expect, it } from "vitest";

import {
  computeEstimate,
  lineTotalMinor,
} from "../../app/lib/estimates/totals";

describe("line totals", () => {
  it("multiplies thousandths by kopeck and rounds to a kopeck", () => {
    expect(lineTotalMinor(12_500, 10_000)).toBe(125_000);
    expect(lineTotalMinor(1_250, 333)).toBe(416);
    expect(lineTotalMinor(1_500, 333)).toBe(500);
    expect(lineTotalMinor(0, 10_000)).toBe(0);
  });
});

describe("estimate totals", () => {
  it("returns zero for an empty estimate", () => {
    expect(computeEstimate([])).toEqual({ sections: [], totalMinor: 0 });
    expect(computeEstimate([{ items: [] }])).toEqual({
      sections: [{ lineTotalsMinor: [], totalMinor: 0 }],
      totalMinor: 0,
    });
  });

  it("sums every line and every section", () => {
    const totals = computeEstimate([
      {
        items: [
          { quantityMilli: 12_500, unitPriceMinor: 10_000 },
          { quantityMilli: 2_000, unitPriceMinor: 4_999 },
        ],
      },
      {
        items: [{ quantityMilli: 1_000, unitPriceMinor: 100 }],
      },
    ]);

    expect(totals).toEqual({
      sections: [
        { lineTotalsMinor: [125_000, 9_998], totalMinor: 134_998 },
        { lineTotalsMinor: [100], totalMinor: 100 },
      ],
      totalMinor: 135_098,
    });
  });
});
