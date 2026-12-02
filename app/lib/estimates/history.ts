/**
 * Suggestions drawn from the user's own previous estimate lines.
 *
 * The module is pure: it receives rows that the server has already scoped to
 * one owner and turns them into a short list. Deduplication is
 * case-insensitive, the most recent use supplies the unit and the price, and
 * the order is frequency first, recency second, so the everyday work is at the
 * top of the list.
 *
 * Stored lines have no timestamp of their own, so the server passes the date
 * of the estimate the line belongs to as `usedAt`.
 */

export const HISTORY_SUGGESTION_LIMIT = 20;

export type HistoryRow = {
  name: string;
  unit: string;
  unitPriceMinor: number;
  usedAt: Date;
};

export type HistorySuggestion = {
  name: string;
  unit: string;
  unitPriceMinor: number;
  /** How many times the name occurs in the user's history. */
  count: number;
};

type Entry = {
  suggestion: HistorySuggestion;
  latest: number;
};

/**
 * Units for the datalist: the common list first, then any unit the user has
 * already typed. Deduplication ignores case so "М²" and "м²" are one option.
 */
export function collectUnitOptions(
  suggestions: readonly HistorySuggestion[],
  commonUnits: readonly string[],
): string[] {
  const seen = new Set<string>();
  const options: string[] = [];

  for (const raw of [
    ...commonUnits,
    ...suggestions.map((entry) => entry.unit),
  ]) {
    const unit = raw.trim();
    const key = unit.toLowerCase();

    if (unit.length === 0 || seen.has(key)) continue;

    seen.add(key);
    options.push(unit);
  }

  return options;
}

/**
 * Merge the rows into unique suggestions. The result is a new array of new
 * objects: the caller can pass it to the browser without leaking rows.
 */
export function selectHistorySuggestions(
  rows: readonly HistoryRow[],
  limit = HISTORY_SUGGESTION_LIMIT,
): HistorySuggestion[] {
  const byKey = new Map<string, Entry>();

  for (const row of rows) {
    const name = row.name.trim();

    if (name.length === 0) continue;

    const key = name.toLowerCase();
    const usedAt = row.usedAt.getTime();
    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, {
        suggestion: {
          name,
          unit: row.unit,
          unitPriceMinor: row.unitPriceMinor,
          count: 1,
        },
        latest: usedAt,
      });
      continue;
    }

    existing.suggestion.count += 1;

    if (usedAt > existing.latest) {
      existing.latest = usedAt;
      existing.suggestion.name = name;
      existing.suggestion.unit = row.unit;
      existing.suggestion.unitPriceMinor = row.unitPriceMinor;
    }
  }

  const entries = [...byKey.values()];

  // The array was built here, so sorting it in place reorders nothing the
  // caller owns.
  // oxlint-disable-next-line unicorn/no-array-sort
  entries.sort(
    (a, b) =>
      b.suggestion.count - a.suggestion.count ||
      b.latest - a.latest ||
      a.suggestion.name.localeCompare(b.suggestion.name, "ru"),
  );

  return entries.slice(0, Math.max(0, limit)).map((entry) => entry.suggestion);
}
