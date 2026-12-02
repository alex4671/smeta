import { describe, expect, it } from "vitest";

import {
  collectUnitOptions,
  selectHistorySuggestions,
  type HistoryRow,
} from "../../app/lib/estimates/history";

function row(
  name: string,
  unit: string,
  unitPriceMinor: number,
  usedAt: string,
): HistoryRow {
  return { name, unit, unitPriceMinor, usedAt: new Date(usedAt) };
}

describe("history suggestions", () => {
  it("deduplicates names case-insensitively and counts every use", () => {
    const suggestions = selectHistorySuggestions([
      row("Поклейка обоев", "м²", 45_000, "2026-11-01T10:00:00Z"),
      row("поклейка обоев", "м²", 45_000, "2026-11-02T10:00:00Z"),
      row("Укладка ламината", "м²", 55_000, "2026-11-03T10:00:00Z"),
    ]);

    expect(suggestions).toEqual([
      {
        name: "поклейка обоев",
        unit: "м²",
        unitPriceMinor: 45_000,
        count: 2,
      },
      {
        name: "Укладка ламината",
        unit: "м²",
        unitPriceMinor: 55_000,
        count: 1,
      },
    ]);
  });

  it("takes the unit and price from the most recent use", () => {
    const suggestions = selectHistorySuggestions([
      row("Поклейка обоев", "м²", 45_000, "2026-10-01T10:00:00Z"),
      row("Поклейка обоев", "рулон", 120_000, "2026-11-20T10:00:00Z"),
      row("Поклейка обоев", "м²", 50_000, "2026-11-01T10:00:00Z"),
    ]);

    expect(suggestions).toEqual([
      {
        name: "Поклейка обоев",
        unit: "рулон",
        unitPriceMinor: 120_000,
        count: 3,
      },
    ]);
  });

  it("orders by frequency first and recency second", () => {
    const suggestions = selectHistorySuggestions([
      row("Редкая", "шт.", 1_000, "2026-12-01T10:00:00Z"),
      row("Частая", "шт.", 1_000, "2026-11-01T10:00:00Z"),
      row("Частая", "шт.", 1_000, "2026-11-02T10:00:00Z"),
      row("Средняя", "шт.", 1_000, "2026-10-01T10:00:00Z"),
      row("Средняя", "шт.", 1_000, "2026-09-01T10:00:00Z"),
      row("Частая", "шт.", 1_000, "2026-11-03T10:00:00Z"),
    ]);

    expect(
      suggestions.map((suggestion) => [suggestion.name, suggestion.count]),
    ).toEqual([
      ["Частая", 3],
      ["Средняя", 2],
      ["Редкая", 1],
    ]);
  });

  it("keeps the limit and drops blank names", () => {
    const suggestions = selectHistorySuggestions(
      [
        row("  ", "шт.", 1_000, "2026-12-01T12:00:00Z"),
        row("Первая", "шт.", 1_000, "2026-12-01T10:00:00Z"),
        row("Вторая", "шт.", 1_000, "2026-12-01T12:00:00Z"),
        row("Третья", "шт.", 1_000, "2026-12-01T11:00:00Z"),
      ],
      2,
    );

    expect(suggestions.map((suggestion) => suggestion.name)).toEqual([
      "Вторая",
      "Третья",
    ]);
  });

  it("offers the common units first and adds the user's own ones once", () => {
    const suggestions = [
      { name: "Поклейка", unit: "рулон", unitPriceMinor: 1_000, count: 3 },
      { name: "Укладка", unit: "М²", unitPriceMinor: 1_000, count: 1 },
    ];

    expect(collectUnitOptions(suggestions, ["шт.", "м²"])).toEqual([
      "шт.",
      "м²",
      "рулон",
    ]);
  });

  it("trims a stored name before offering it", () => {
    const suggestions = selectHistorySuggestions([
      row("  Поклейка обоев  ", "м²", 45_000, "2026-11-01T10:00:00Z"),
    ]);

    expect(suggestions[0]?.name).toBe("Поклейка обоев");
  });
});
