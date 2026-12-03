import { describe, expect, it } from "vitest";

import {
  arpuMinor,
  churnRate,
  conversion,
  DAY_MS,
  formatDuration,
  formatPercentValue,
  formatShare,
  median,
  minutesBetween,
  parseAnalyticsPeriod,
  periodLabel,
  periodWindow,
  ratio,
} from "../../app/lib/analytics/metrics";

const NOW = new Date("2026-12-03T12:00:00.000Z");

describe("analytics windows", () => {
  it("ends at now and starts exactly thirty days earlier", () => {
    const window = periodWindow("30d", NOW);

    expect(window.end).toEqual(NOW);
    expect(window.start?.toISOString()).toBe("2026-11-03T12:00:00.000Z");
    expect(window.end.getTime() - window.start!.getTime()).toBe(30 * DAY_MS);
  });

  it("keeps all time open-ended and defaults an unknown query value", () => {
    expect(periodWindow("all", NOW)).toEqual({ start: null, end: NOW });
    expect(parseAnalyticsPeriod("all")).toBe("all");
    expect(parseAnalyticsPeriod("30d")).toBe("30d");
    expect(parseAnalyticsPeriod("365")).toBe("30d");
    expect(parseAnalyticsPeriod(null)).toBe("30d");
    expect(periodLabel("30d")).toBe("Последние 30 дней");
    expect(periodLabel("all")).toBe("Всё время");
  });
});

describe("ratios", () => {
  it("never invents a percentage with an empty denominator", () => {
    expect(ratio(0, 0)).toEqual({
      numerator: 0,
      denominator: 0,
      value: null,
    });
    expect(formatShare(ratio(0, 0))).toBe("—");
    expect(conversion(0, 0)).toBeNull();
  });

  it("clamps bad counts and keeps a real share exact", () => {
    expect(ratio(1, 4)).toEqual({
      numerator: 1,
      denominator: 4,
      value: 0.25,
    });
    expect(ratio(5, 4).value).toBe(1);
    expect(ratio(-1, 4).numerator).toBe(0);
    expect(ratio(1, -4).denominator).toBe(0);
    expect(conversion(10, 3)).toBe(0.3);
  });

  it("formats shares with a Russian decimal comma", () => {
    expect(formatPercentValue(0)).toBe("0%");
    expect(formatPercentValue(0.256)).toBe("25,6%");
    expect(formatPercentValue(1)).toBe("100%");
    expect(formatPercentValue(null)).toBe("—");
  });
});

describe("money and retention formulas", () => {
  it("returns null ARPU when nobody is paying", () => {
    expect(arpuMinor(0, 0)).toBeNull();
    expect(arpuMinor(0, 2)).toBe(0);
    expect(arpuMinor(298_000, 2)).toBe(149_000);
    expect(arpuMinor(100, 3)).toBe(33);
  });

  it("treats an empty churn cohort as unknown, not zero", () => {
    expect(churnRate(0, 0).value).toBeNull();
    expect(churnRate(10, 2).value).toBe(0.2);
    expect(churnRate(10, 20).value).toBe(1);
  });

  it("computes a median for odd and even lists", () => {
    expect(median([])).toBeNull();
    expect(median([3])).toBe(3);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(3);
  });
});

describe("duration labels", () => {
  it("never counts a missing duration as zero", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(0)).toBe("0 мин");
    expect(formatDuration(30)).toBe("30 мин");
    expect(formatDuration(90)).toBe("1,5 ч");
    expect(formatDuration(2 * 24 * 60)).toBe("2 дн");
    expect(minutesBetween(NOW, new Date(NOW.getTime() - DAY_MS))).toBe(0);
    expect(minutesBetween(NOW, new Date(NOW.getTime() + 90 * 60_000))).toBe(90);
  });
});
