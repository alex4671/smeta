import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  addMonthsClamped,
  annualAmountMinor,
  calculateProRataRefund,
  formatAmountMinor,
  formatInterval,
  formatRub,
  getPlan,
  isPlanEnabled,
  listPlans,
  parseAmountMinor,
  planForAmount,
  planOffers,
} from "../../app/lib/billing/plans.server";

// This is the one place that pins the catalogue's prices on purpose. Every
// other billing test derives its amounts from plans.server.ts.
// This is the one place that pins the catalogue's prices on purpose. Every
// other billing test derives its amounts from plans.server.ts.
describe("plan catalogue", () => {
  const ladder: Array<{
    id: string;
    name: string;
    monthly: number;
    annual: number;
    monthlyLabel: string;
    annualLabel: string;
  }> = [
    {
      id: "start",
      name: "Старт",
      monthly: 69_000,
      annual: 703_800,
      monthlyLabel: "690 ₽",
      annualLabel: "7 038 ₽",
    },
    {
      id: "pro",
      name: "Про",
      monthly: 149_000,
      annual: 1_519_800,
      monthlyLabel: "1 490 ₽",
      annualLabel: "15 198 ₽",
    },
    {
      id: "team",
      name: "Бригада",
      monthly: 299_000,
      annual: 3_049_800,
      monthlyLabel: "2 990 ₽",
      annualLabel: "30 498 ₽",
    },
    {
      id: "business",
      name: "Бизнес",
      monthly: 699_000,
      annual: 7_129_800,
      monthlyLabel: "6 990 ₽",
      annualLabel: "71 298 ₽",
    },
  ];

  for (const tier of ladder) {
    it("prices " + tier.name + " monthly and annually", () => {
      const monthly = getPlan(tier.id + "-monthly");
      const annual = getPlan(tier.id + "-annual");

      expect(monthly).toMatchObject({
        id: tier.id + "-monthly",
        name: tier.name,
        amountMinor: tier.monthly,
        currency: "RUB",
        interval: "month",
        intervalMonths: 1,
      });
      expect(formatRub(monthly!.amountMinor)).toBe(tier.monthlyLabel);
      expect(formatInterval(monthly!)).toBe("1 месяц");

      expect(annual).toMatchObject({
        id: tier.id + "-annual",
        name: tier.name,
        amountMinor: tier.annual,
        interval: "year",
        intervalMonths: 12,
      });
      expect(formatRub(annual!.amountMinor)).toBe(tier.annualLabel);
      expect(formatInterval(annual!)).toBe("12 месяцев");
      expect(annual!.amountMinor).toBe(annualAmountMinor(monthly!.amountMinor));
    });
  }

  it("ignores an unknown plan identifier", () => {
    expect(getPlan("pro-lifetime")).toBeNull();
    expect(getPlan(undefined)).toBeNull();
    expect(getPlan("toString")).toBeNull();
  });

  it("offers every sellable tier, monthly then annual", () => {
    expect(
      planOffers({ annualEnabled: true }).map((offer) => offer.planId),
    ).toEqual([
      "start-monthly",
      "start-annual",
      "pro-monthly",
      "pro-annual",
      "team-monthly",
      "team-annual",
      "business-monthly",
      "business-annual",
    ]);
    expect(
      planOffers({ annualEnabled: false }).map((offer) => offer.planId),
    ).toEqual([
      "start-monthly",
      "pro-monthly",
      "team-monthly",
      "business-monthly",
    ]);
  });

  it("still resolves a legacy identifier and every legacy amount", () => {
    expect(getPlan("business-monthly")).toMatchObject({
      id: "business-monthly",
      name: "Бизнес",
      amountMinor: 699_000,
    });
    expect(planForAmount(990_000, "RUB")).toMatchObject({
      id: "business-monthly",
      amountMinor: 990_000,
    });
    expect(planForAmount(199_000, "RUB")).toMatchObject({
      id: "pro-monthly",
      amountMinor: 199_000,
    });
    expect(planForAmount(2_029_800, "rub")).toMatchObject({
      id: "pro-annual",
      amountMinor: 2_029_800,
    });
    expect(planForAmount(10_098_000, "rub")?.id).toBe("business-annual");
  });

  it("only offers annual when the switch is on", () => {
    expect(listPlans({ annualEnabled: false }).map((plan) => plan.id)).toEqual([
      "start-monthly",
      "pro-monthly",
      "team-monthly",
      "business-monthly",
    ]);
    expect(listPlans({ annualEnabled: true }).map((plan) => plan.id)).toEqual([
      "start-monthly",
      "start-annual",
      "pro-monthly",
      "pro-annual",
      "team-monthly",
      "team-annual",
      "business-monthly",
      "business-annual",
    ]);
    expect(
      isPlanEnabled(getPlan("pro-annual")!, { annualEnabled: false }),
    ).toBe(false);
  });
});

describe("money formatting", () => {
  it("formats integer minor units as the provider's decimal string", () => {
    expect(formatAmountMinor(49_000)).toBe("490.00");
    expect(formatAmountMinor(490_000)).toBe("4900.00");
    expect(formatAmountMinor(49_099)).toBe("490.99");
    expect(formatAmountMinor(5)).toBe("0.05");
    expect(formatAmountMinor(0)).toBe("0.00");
  });

  it("parses the provider's decimal string back to integer minor units", () => {
    for (const value of [0, 5, 99, 100, 49_000, 490_000, 123_456]) {
      expect(parseAmountMinor(formatAmountMinor(value))).toBe(value);
    }
    expect(parseAmountMinor("490.5")).toBe(49_050);
    expect(parseAmountMinor("490")).toBe(49_000);
    expect(parseAmountMinor("490.001")).toBeNull();
    expect(parseAmountMinor("four hundred")).toBeNull();
    expect(parseAmountMinor(490)).toBeNull();
  });

  it("formats rubles deterministically without locale data", () => {
    expect(formatRub(49_000)).toBe("490 ₽");
    expect(formatRub(49_050)).toBe("490,50 ₽");
    expect(formatRub(490_000)).toBe("4 900 ₽");
    expect(formatRub(1_234_567)).toBe("12 345,67 ₽");
    expect(formatRub(0)).toBe("0 ₽");
  });
});

describe("period arithmetic", () => {
  it("clamps a 31st to the last day of a shorter month", () => {
    expect(
      addMonthsClamped(new Date("2026-01-31T10:15:30.000Z"), 1).toISOString(),
    ).toBe("2026-02-28T10:15:30.000Z");
  });

  it("keeps a leap-day anniversary on February 29 in a leap year", () => {
    expect(
      addMonthsClamped(new Date("2028-01-31T00:00:00.000Z"), 1).toISOString(),
    ).toBe("2028-02-29T00:00:00.000Z");
  });

  it("clamps a leap day twelve months forward", () => {
    expect(
      addMonthsClamped(new Date("2028-02-29T12:00:00.000Z"), 12).toISOString(),
    ).toBe("2029-02-28T12:00:00.000Z");
  });

  it("never rolls a 31st into the following month", () => {
    const result = addMonthsClamped(new Date("2026-03-31T00:00:00.000Z"), 4);

    expect(result.toISOString().slice(0, 7)).toBe("2026-07");
    expect(result.getUTCDate()).toBe(31);
  });

  it("preserves the UTC time of day", () => {
    const result = addMonthsClamped(new Date("2026-05-31T23:59:59.999Z"), 3);

    expect(result.toISOString()).toBe("2026-08-31T23:59:59.999Z");
  });

  const dateArbitrary = fc.date({
    min: new Date("2000-01-01T00:00:00.000Z"),
    max: new Date("2100-12-31T23:59:59.999Z"),
    noInvalidDate: true,
  });

  it("lands in the requested calendar month, with a clamped day", () => {
    fc.assert(
      fc.property(
        dateArbitrary,
        fc.integer({ min: 0, max: 60 }),
        (date, months) => {
          const result = addMonthsClamped(date, months);
          const expectedMonth = (date.getUTCMonth() + months) % 12;
          const targetYear =
            date.getUTCFullYear() +
            Math.floor((date.getUTCMonth() + months) / 12);
          const lastDay = new Date(
            Date.UTC(targetYear, expectedMonth + 1, 0),
          ).getUTCDate();

          expect(result.getUTCFullYear()).toBe(targetYear);
          expect(result.getUTCMonth()).toBe(expectedMonth);
          expect(result.getUTCDate()).toBe(
            Math.min(date.getUTCDate(), lastDay),
          );
          expect(result.getUTCHours()).toBe(date.getUTCHours());
          expect(result.getUTCMinutes()).toBe(date.getUTCMinutes());
          expect(result.getUTCSeconds()).toBe(date.getUTCSeconds());
          expect(result.getUTCMilliseconds()).toBe(date.getUTCMilliseconds());
        },
      ),
    );
  });

  it("is monotonic across added months", () => {
    fc.assert(
      fc.property(
        dateArbitrary,
        fc.integer({ min: 0, max: 30 }),
        (date, months) => {
          expect(addMonthsClamped(date, months).getTime()).toBeLessThanOrEqual(
            addMonthsClamped(date, months + 1).getTime(),
          );
        },
      ),
    );
  });
});

describe("pro-rata refund", () => {
  const periodStart = new Date("2026-11-01T00:00:00.000Z");
  const periodEnd = new Date("2026-12-01T00:00:00.000Z");

  it("refunds the whole amount before the period starts", () => {
    expect(
      calculateProRataRefund({
        amountMinor: 49_000,
        periodStart,
        periodEnd,
        at: new Date("2026-10-31T00:00:00.000Z"),
      }),
    ).toBe(49_000);
  });

  it("refunds nothing at or after the period end", () => {
    expect(
      calculateProRataRefund({
        amountMinor: 49_000,
        periodStart,
        periodEnd,
        at: periodEnd,
      }),
    ).toBe(0);
  });

  it("refunds the unused half, rounded down to the kopeck", () => {
    const midpoint = new Date(
      periodStart.getTime() + (periodEnd.getTime() - periodStart.getTime()) / 2,
    );

    expect(
      calculateProRataRefund({
        amountMinor: 49_001,
        periodStart,
        periodEnd,
        at: midpoint,
      }),
    ).toBe(24_500);
  });

  it("never returns more than was paid", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000_000 }),
        fc.integer({ min: 1, max: 10_000_000_000 }),
        fc.integer({ min: 0, max: 10_000_000_000 }),
        (amountMinor, durationMs, offsetMs) => {
          const start = new Date(1_700_000_000_000);
          const end = new Date(start.getTime() + durationMs);
          const at = new Date(start.getTime() + offsetMs);
          const refund = calculateProRataRefund({
            amountMinor,
            periodStart: start,
            periodEnd: end,
            at,
          });

          expect(refund).toBeGreaterThanOrEqual(0);
          expect(refund).toBeLessThanOrEqual(amountMinor);
          expect(Number.isInteger(refund)).toBe(true);
        },
      ),
    );
  });

  it("decreases as time passes", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 5_000_000_000 }),
        fc.integer({ min: 0, max: 5_000_000_000 }),
        fc.integer({ min: 0, max: 5_000_000_000 }),
        (amountMinor, durationMs, offsetA, offsetB) => {
          const start = new Date(1_700_000_000_000);
          const end = new Date(start.getTime() + durationMs);
          const early = Math.min(offsetA, offsetB);
          const late = Math.max(offsetA, offsetB);

          const refundAt = (offset: number) =>
            calculateProRataRefund({
              amountMinor,
              periodStart: start,
              periodEnd: end,
              at: new Date(start.getTime() + offset),
            });

          expect(refundAt(early)).toBeGreaterThanOrEqual(refundAt(late));
        },
      ),
    );
  });
});
