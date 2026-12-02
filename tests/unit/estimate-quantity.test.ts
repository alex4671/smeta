import { describe, expect, it } from "vitest";

import { parseQuantityMilli } from "../../app/lib/utils/quantity";

describe("quantity parsing", () => {
  it("accepts a comma or a dot as the decimal separator", () => {
    expect(parseQuantityMilli("12,5")).toBe(12_500);
    expect(parseQuantityMilli("12.5")).toBe(12_500);
  });

  it("accepts whole numbers and up to three fractional digits", () => {
    expect(parseQuantityMilli("12")).toBe(12_000);
    expect(parseQuantityMilli("0")).toBe(0);
    expect(parseQuantityMilli("0,001")).toBe(1);
    expect(parseQuantityMilli("12,500")).toBe(12_500);
    expect(parseQuantityMilli(" 12,5 ")).toBe(12_500);
  });

  it("rejects garbage, negatives and more than three fractional digits", () => {
    for (const value of [
      "",
      " ",
      "мусор",
      "12,5 м²",
      "12,3456",
      "12,",
      ",5",
      "-1",
      "1 000",
      "1.2.3",
      null,
      undefined,
      12,
    ]) {
      expect(parseQuantityMilli(value)).toBeNull();
    }
  });
});
