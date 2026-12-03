/**
 * Pure analytics arithmetic and the one definition of every window.
 *
 * The server module does the counting in SQL; this file turns those counts
 * into ratios, medians and money. Keeping the formulas here makes the edge
 * cases — a zero denominator, a 30-day boundary, a user whose first estimate
 * is too recent to have a D30 answer — testable without a database.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

export const ANALYTICS_PERIODS = ["30d", "all"] as const;
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];

export function isAnalyticsPeriod(value: unknown): value is AnalyticsPeriod {
  return (
    typeof value === "string" &&
    (ANALYTICS_PERIODS as readonly string[]).includes(value)
  );
}

export function periodWindow(
  period: AnalyticsPeriod,
  now: Date,
): { start: Date | null; end: Date } {
  return {
    start: period === "30d" ? new Date(now.getTime() - 30 * DAY_MS) : null,
    end: now,
  };
}

export type Ratio = {
  numerator: number;
  denominator: number;
  /** Null when the denominator is zero: never invent a percentage. */
  value: number | null;
};

export function ratio(numerator: number, denominator: number): Ratio {
  const safeNumerator = Math.max(0, numerator);
  const safeDenominator = Math.max(0, denominator);

  return {
    numerator: safeNumerator,
    denominator: safeDenominator,
    value:
      safeDenominator === 0
        ? null
        : Math.min(1, safeNumerator / safeDenominator),
  };
}

/** A conversion is the ratio of two stage counts, never a rounded percent. */
export function conversion(from: number, to: number): number | null {
  return ratio(to, from).value;
}

/** Average monthly revenue per active paying account, in integer kopeck. */
export function arpuMinor(
  mrrMinor: number,
  payingUsers: number,
): number | null {
  if (payingUsers <= 0) return null;

  return Math.round(mrrMinor / payingUsers);
}

/** Churn is a ratio like every other rate; a zero cohort is not 0%. */
export function churnRate(activeAtStart: number, churned: number): Ratio {
  return ratio(churned, activeAtStart);
}

/** A median used only where the caller already has a small ordered list. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;

  const sorted = values.slice();

  for (let index = 1; index < sorted.length; index += 1) {
    const value = sorted[index]!;
    let position = index - 1;

    while (position >= 0 && (sorted[position] ?? 0) > value) {
      sorted[position + 1] = sorted[position]!;
      position -= 1;
    }

    sorted[position + 1] = value;
  }

  const middle = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 1) return sorted[middle] ?? null;

  return Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
}

/** Whole minutes between two moments, never negative. */
export function minutesBetween(from: Date, to: Date): number {
  return Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
}

/** "3 мин", "2,5 ч", "4,2 дн" — short enough for a metric card. */
export function formatDuration(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 60) return minutes + " мин";

  if (minutes < 24 * 60) {
    return formatDecimal(minutes / 60) + " ч";
  }

  return formatDecimal(minutes / (24 * 60)) + " дн";
}

function formatDecimal(value: number): string {
  return value.toFixed(1).replace(".", ",").replace(",0", "");
}

/** A share value (0..1) as a Russian percentage. Null is an em dash. */
export function formatPercentValue(value: number | null): string {
  if (value === null) return "—";

  return formatDecimal(value * 100) + "%";
}

/** A share as a Russian percentage. A null denominator is an em dash. */
export function formatShare(share: Ratio): string {
  return formatPercentValue(share.value);
}

/** The human label of a period, used by the page and the meta description. */
export function periodLabel(period: AnalyticsPeriod): string {
  return period === "30d" ? "Последние 30 дней" : "Всё время";
}

/** The direct URL value; an unknown query parameter reads as the default. */
export function parseAnalyticsPeriod(value: string | null): AnalyticsPeriod {
  return isAnalyticsPeriod(value) ? value : "30d";
}
