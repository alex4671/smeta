import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { formatRublesInput, parseRubMinor } from "../../app/lib/utils/money";
import { formatPercentBp, parsePercentBp } from "../../app/lib/utils/percent";
import {
  formatQuantityMilli,
  parseQuantityMilli,
} from "../../app/lib/utils/quantity";

describe("rubles parsing", () => {
  it("accepts a comma or a dot and up to two fractional digits", () => {
    expect(parseRubMinor("490.5")).toBe(49_050);
    expect(parseRubMinor("490,5")).toBe(49_050);
    expect(parseRubMinor("490")).toBe(49_000);
    expect(parseRubMinor("0,01")).toBe(1);
    expect(parseRubMinor("0")).toBe(0);
    expect(parseRubMinor(" 12,50 ")).toBe(1_250);
  });

  it("accepts spaces as thousands separators", () => {
    expect(parseRubMinor("1 200")).toBe(120_000);
    expect(parseRubMinor("1 200,50")).toBe(120_050);
    expect(parseRubMinor("12\u00a0345,67")).toBe(1_234_567);
  });

  it("rejects garbage, negatives and a third fractional digit", () => {
    for (const value of [
      "",
      " ",
      "мусор",
      "12,345",
      "12,",
      ",5",
      "-1",
      "1.2.3",
      "+10",
      null,
      undefined,
      490,
    ]) {
      expect(parseRubMinor(value)).toBeNull();
    }
  });

  it("formats a ruble amount for a text input without grouping", () => {
    expect(formatRublesInput(49_050)).toBe("490,50");
    expect(formatRublesInput(49_000)).toBe("490");
    expect(formatRublesInput(123_456)).toBe("1234,56");
    expect(formatRublesInput(0)).toBe("0");
  });
});

describe("quantity formatting", () => {
  it("prints a stored quantity without trailing zeros", () => {
    expect(formatQuantityMilli(12_500)).toBe("12,5");
    expect(formatQuantityMilli(12_000)).toBe("12");
    expect(formatQuantityMilli(12_345)).toBe("12,345");
    expect(formatQuantityMilli(1)).toBe("0,001");
    expect(formatQuantityMilli(0)).toBe("0");
  });

  it("round-trips through the parser", () => {
    for (const value of [0, 1, 12_000, 12_345, 999_999]) {
      expect(parseQuantityMilli(formatQuantityMilli(value))).toBe(value);
    }
  });

  it("rejects a negative or fractional stored quantity", () => {
    expect(() => formatQuantityMilli(-1)).toThrow(
      "Quantity must be a non-negative safe integer.",
    );
    expect(() => formatQuantityMilli(1.5)).toThrow(
      "Quantity must be a non-negative safe integer.",
    );
  });
});

describe("parser properties", () => {
  it("round-trips every stored quantity", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
        (quantityMilli) => {
          expect(parseQuantityMilli(formatQuantityMilli(quantityMilli))).toBe(
            quantityMilli,
          );
        },
      ),
      { numRuns: 200 },
    );
  });

  it("round-trips every ruble amount", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000_000_000 }),
        (amountMinor) => {
          expect(parseRubMinor(formatRublesInput(amountMinor))).toBe(
            amountMinor,
          );
        },
      ),
      { numRuns: 200 },
    );
  });

  it("round-trips every valid basis point value", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), (basisPoints) => {
        expect(parsePercentBp(formatPercentBp(basisPoints))).toBe(basisPoints);
      }),
      { numRuns: 200 },
    );
  });

  it("never accepts a negative amount", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), (amount) => {
        expect(parseRubMinor("-" + amount)).toBeNull();
        expect(parseQuantityMilli("-" + amount)).toBeNull();
        expect(parsePercentBp("-" + amount)).toBeNull();
      }),
      { numRuns: 100 },
    );
  });
});

describe("percent parsing", () => {
  it("turns a percent into basis points", () => {
    expect(parsePercentBp("12,5")).toBe(1_250);
    expect(parsePercentBp("12.5")).toBe(1_250);
    expect(parsePercentBp("0")).toBe(0);
    expect(parsePercentBp("100")).toBe(10_000);
    expect(parsePercentBp("1000")).toBe(100_000);
    expect(parsePercentBp("0,01")).toBe(1);
  });

  it("rejects garbage, negatives, a third digit and the global maximum", () => {
    for (const value of [
      "",
      "мусор",
      "12,345",
      "-1",
      "1000,01",
      null,
      undefined,
      12,
    ]) {
      expect(parsePercentBp(value)).toBeNull();
    }
  });

  it("prints basis points for an input", () => {
    expect(formatPercentBp(1_250)).toBe("12,5");
    expect(formatPercentBp(1_000)).toBe("10");
    expect(formatPercentBp(1)).toBe("0,01");
    expect(formatPercentBp(0)).toBe("0");
  });

  it("round-trips valid basis points", () => {
    for (const value of [0, 1, 1_000, 12_500, 100_000]) {
      expect(parsePercentBp(formatPercentBp(value))).toBe(value);
    }
  });
});
