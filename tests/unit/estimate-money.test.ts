import { describe, expect, it } from "vitest";

import {
  formatAmountMinor,
  formatRub,
  parseAmountMinor,
} from "../../app/lib/utils/money";
import {
  formatAmountMinor as plansFormatAmountMinor,
  formatRub as plansFormatRub,
  parseAmountMinor as plansParseAmountMinor,
} from "../../app/lib/billing/plans.server";

describe("shared money helpers", () => {
  it("formats integer minor units for the provider", () => {
    expect(formatAmountMinor(49_000)).toBe("490.00");
    expect(formatAmountMinor(5)).toBe("0.05");
    expect(formatAmountMinor(0)).toBe("0.00");
  });

  it("parses money into integer minor units", () => {
    expect(parseAmountMinor("490.5")).toBe(49_050);
    expect(parseAmountMinor("490")).toBe(49_000);
    expect(parseAmountMinor("0.05")).toBe(5);
    expect(parseAmountMinor("490.001")).toBeNull();
    expect(parseAmountMinor("мусор")).toBeNull();
    expect(parseAmountMinor(490)).toBeNull();
  });

  it("formats rubles deterministically", () => {
    expect(formatRub(49_000)).toBe("490 ₽");
    expect(formatRub(49_050)).toBe("490,50 ₽");
    expect(formatRub(0)).toBe("0 ₽");
  });

  it("is the same helper the plan catalogue re-exports", () => {
    expect(plansFormatRub(1_234_567)).toBe(formatRub(1_234_567));
    expect(plansFormatAmountMinor(49_099)).toBe(formatAmountMinor(49_099));
    expect(plansParseAmountMinor("490.5")).toBe(parseAmountMinor("490.5"));
  });
});
