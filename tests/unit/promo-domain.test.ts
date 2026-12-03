import { describe, expect, it } from "vitest";

import {
  PROMO_RESERVATION_TTL_MS,
  normalizePromoCode,
  promoDiscount,
  promoState,
  type PromoRule,
} from "../../app/lib/billing/promo";

const NOW = new Date("2026-12-03T12:00:00.000Z");

function rule(overrides: Partial<PromoRule> = {}): PromoRule {
  return {
    active: true,
    kind: "percent",
    percentOff: 20,
    amountOffMinor: null,
    startsAt: null,
    endsAt: null,
    ...overrides,
  };
}

describe("promo code normalisation", () => {
  it("folds case and trims the code a payer typed", () => {
    expect(normalizePromoCode("  newyear ")).toBe("NEWYEAR");
    expect(normalizePromoCode("Promo-2026")).toBe("PROMO-2026");
  });

  it("rejects empty and implausible codes", () => {
    expect(normalizePromoCode("")).toBeNull();
    expect(normalizePromoCode("   ")).toBeNull();
    expect(normalizePromoCode("a".repeat(41))).toBeNull();
    expect(normalizePromoCode("КИРИЛЛИЦА")).toBeNull();
  });
});

describe("promo window", () => {
  it("is usable without a window", () => {
    expect(promoState(rule(), NOW)).toEqual({ kind: "usable" });
  });

  it("refuses an inactive code", () => {
    expect(promoState(rule({ active: false }), NOW)).toEqual({
      kind: "inactive",
      reason: "inactive",
    });
  });

  it("refuses before the start and after the end", () => {
    expect(
      promoState(rule({ startsAt: new Date("2026-12-04T00:00:00.000Z") }), NOW),
    ).toEqual({ kind: "inactive", reason: "not_started" });
    expect(
      promoState(rule({ endsAt: new Date("2026-12-03T11:59:59.000Z") }), NOW),
    ).toEqual({ kind: "inactive", reason: "expired" });
  });

  it("is usable on both window boundaries", () => {
    expect(
      promoState(
        rule({
          startsAt: NOW,
          endsAt: NOW,
        }),
        NOW,
      ),
    ).toEqual({ kind: "usable" });
  });
});

describe("promo discount arithmetic", () => {
  it("takes a whole percent of the catalogue price", () => {
    expect(promoDiscount(rule({ percentOff: 20 }), 149_000)).toEqual({
      discountMinor: 29_800,
      amountMinor: 119_200,
    });
  });

  it("rounds a percent discount to the kopeck", () => {
    expect(promoDiscount(rule({ percentOff: 15 }), 69_000)).toEqual({
      discountMinor: 10_350,
      amountMinor: 58_650,
    });
    expect(promoDiscount(rule({ percentOff: 33 }), 1_000)).toEqual({
      discountMinor: 330,
      amountMinor: 670,
    });
  });

  it("applies a fixed discount without going below the minimum charge", () => {
    expect(
      promoDiscount(
        rule({ kind: "fixed", percentOff: null, amountOffMinor: 20_000 }),
        149_000,
      ),
    ).toEqual({ discountMinor: 20_000, amountMinor: 129_000 });
  });

  it("refuses a discount that would leave less than one rouble to pay", () => {
    expect(
      promoDiscount(
        rule({ kind: "fixed", percentOff: null, amountOffMinor: 149_000 }),
        149_000,
      ),
    ).toBeNull();
    expect(promoDiscount(rule({ percentOff: 99 }), 100)).toBeNull();
    expect(promoDiscount(rule({ percentOff: 100 }), 149_000)).toBeNull();
  });

  it("refuses malformed rules instead of guessing", () => {
    expect(promoDiscount(rule({ percentOff: 0 }), 149_000)).toBeNull();
    expect(promoDiscount(rule({ percentOff: null }), 149_000)).toBeNull();
    expect(
      promoDiscount(
        rule({ kind: "fixed", percentOff: null, amountOffMinor: 0 }),
        149_000,
      ),
    ).toBeNull();
    expect(promoDiscount(rule(), 0)).toBeNull();
  });

  it("always leaves a payable amount inside the price", () => {
    for (let percent = 1; percent <= 99; percent += 1) {
      const price = 149_001;
      const result = promoDiscount(rule({ percentOff: percent }), price);

      expect(result).not.toBeNull();
      expect(result!.amountMinor).toBeGreaterThanOrEqual(100);
      expect(result!.amountMinor).toBeLessThanOrEqual(price);
      expect(result!.discountMinor).toBe(price - result!.amountMinor);
    }
  });
});

describe("promo reservation policy", () => {
  it("expires an abandoned reservation after a day", () => {
    expect(PROMO_RESERVATION_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });
});
