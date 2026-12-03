import { describe, expect, it } from "vitest";

import {
  buildEstimateImportRows,
  checkEstimateImportFile,
  detectEstimateHeader,
  detectEstimateKind,
  draftsFromEstimateSheet,
  estimateColumnsAreUsable,
  guessEstimateColumns,
  normalizeEstimateUnit,
  type EstimateImportDraft,
} from "../../app/lib/ai/estimate-import";
import { createLocalProvider } from "../../app/lib/ai/local-provider";

const ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]);

function draft(
  overrides: Partial<EstimateImportDraft> = {},
): EstimateImportDraft {
  return {
    rowNumber: 2,
    kind: "work",
    name: "Укладка плитки",
    unit: "м2",
    quantity: "12,5",
    price: "1 200,50",
    section: "",
    ...overrides,
  };
}

describe("estimate import file boundary", () => {
  it("accepts csv and xlsx only when the bytes agree with the extension", () => {
    expect(
      checkEstimateImportFile({
        name: "old.csv",
        bytes: new TextEncoder().encode("Название;Цена"),
      }),
    ).toEqual({ ok: true, value: "csv" });
    expect(
      checkEstimateImportFile({ name: "old.xlsx", bytes: ZIP_BYTES }),
    ).toEqual({ ok: true, value: "xlsx" });

    expect(
      checkEstimateImportFile({
        name: "old.xlsx",
        bytes: new TextEncoder().encode("not a zip"),
      }),
    ).toMatchObject({ ok: false });
    expect(
      checkEstimateImportFile({ name: "old.csv", bytes: ZIP_BYTES }),
    ).toMatchObject({ ok: false });
  });

  it("refuses pdf, photos, .xls and empty or oversized files with a sentence", () => {
    const bytes = new TextEncoder().encode("data");

    expect(checkEstimateImportFile({ name: "old.pdf", bytes })).toMatchObject({
      ok: false,
      error: expect.stringContaining("PDF"),
    });
    expect(checkEstimateImportFile({ name: "old.jpg", bytes })).toMatchObject({
      ok: false,
      error: expect.stringContaining("Фото"),
    });
    expect(checkEstimateImportFile({ name: "old.xls", bytes })).toMatchObject({
      ok: false,
      error: expect.stringContaining(".xls"),
    });
    expect(
      checkEstimateImportFile({ name: "old.csv", bytes: new Uint8Array() }),
    ).toMatchObject({ ok: false, error: "Файл пуст." });
  });
});

describe("estimate import header and rows", () => {
  const rows = [
    ["Смета на ремонт квартиры", "", "", ""],
    ["Наименование", "Ед.", "Кол-во", "Цена"],
    ["Укладка плитки", "м2", "12,5", "1 200,50"],
    ["Раздел: Стены", "", "", ""],
    ["Керамогранит", "м2", "14", "850"],
    ["Итого", "", "", "18 000"],
  ];

  it("finds a header below a title and maps columns by labels", () => {
    const header = detectEstimateHeader(rows);

    expect(header.index).toBe(1);
    expect(header.headers).toEqual(["Наименование", "Ед.", "Кол-во", "Цена"]);
    expect(header.columns).toEqual({
      name: 0,
      unit: 1,
      quantity: 2,
      price: 3,
      section: null,
      kind: null,
    });
    expect(estimateColumnsAreUsable(header.columns)).toBe(true);
  });

  it("reads rows, keeps a section and skips summary lines", () => {
    const header = detectEstimateHeader(rows);
    const parsed = draftsFromEstimateSheet(rows, header.index, header.columns);

    expect(parsed.truncated).toBe(false);
    expect(parsed.drafts).toEqual([
      {
        rowNumber: 3,
        kind: "work",
        name: "Укладка плитки",
        unit: "м2",
        quantity: "12,5",
        price: "1 200,50",
        section: "",
      },
      {
        rowNumber: 5,
        kind: "material",
        name: "Керамогранит",
        unit: "м2",
        quantity: "14",
        price: "850",
        section: "Стены",
      },
    ]);
  });

  it("labels works and materials without an explicit kind column", () => {
    expect(detectEstimateKind("Укладка плитки")).toBe("work");
    expect(detectEstimateKind("Демонтаж стяжки")).toBe("work");
    expect(detectEstimateKind("Керамогранит")).toBe("material");
    expect(detectEstimateKind("Клей для плитки")).toBe("material");
    expect(detectEstimateKind("Керамогранит", "работа")).toBe("work");
    expect(detectEstimateKind("Монтаж", "материал")).toBe("material");
  });

  it("canonicalises the units people type and leaves an unknown one alone", () => {
    expect(normalizeEstimateUnit("м2")).toBe("м²");
    expect(normalizeEstimateUnit("кв. м.")).toBe("м²");
    expect(normalizeEstimateUnit("шт")).toBe("шт.");
    expect(normalizeEstimateUnit("п.м.")).toBe("м.п.");
    expect(normalizeEstimateUnit("компл")).toBe("компл.");
    expect(normalizeEstimateUnit("услуга")).toBe("услуга");
  });

  it("does not treat a data row as a header", () => {
    const header = detectEstimateHeader([
      ["Укладка плитки", "м2", "12", "1200"],
      ["Керамогранит", "м2", "14", "850"],
    ]);

    expect(header.index).toBe(-1);
    expect(estimateColumnsAreUsable(header.columns)).toBe(false);
  });

  it("uses a kind column and never lets a duplicated column be reused", () => {
    const columns = guessEstimateColumns([
      "Вид работ",
      "Наименование",
      "Ед.",
      "Кол-во",
      "Цена",
      "Цена",
    ]);

    expect(columns).toEqual({
      name: 1,
      unit: 2,
      quantity: 3,
      price: 4,
      section: null,
      kind: 0,
    });
  });
});

describe("estimate import row validation", () => {
  it("parses quantity and kopecks and computes the line total", () => {
    const [row] = buildEstimateImportRows([draft()], []);

    expect(row).toMatchObject({
      status: "ok",
      name: "Укладка плитки",
      unit: "м²",
      quantityMilli: 12_500,
      priceMinor: 120_050,
      totalMinor: 1_500_625,
      accepted: true,
      error: null,
    });
  });

  it("keeps an invalid row visible with one plain reason", () => {
    const cases: Array<[Partial<EstimateImportDraft>, string]> = [
      [{ name: "" }, "Укажите название позиции."],
      [{ unit: "" }, "Укажите единицу измерения."],
      [{ quantity: "" }, "Укажите количество."],
      [{ quantity: "0" }, "Количество должно быть больше нуля."],
      [{ quantity: "12,3456" }, "Количество — число до трёх знаков"],
      [{ price: "1,001" }, "Цена — число в рублях"],
      [{ price: "" }, "Укажите цену."],
    ];

    for (const [overrides, message] of cases) {
      const [row] = buildEstimateImportRows([draft(overrides)], []);

      expect(row.status).toBe("error");
      expect(row.error).toContain(message);
      expect(row.accepted).toBe(false);
      expect(row.quantityMilli).toBeNull();
      expect(row.priceMinor).toBeNull();
    }
  });

  it("marks a catalogue duplicate and an in-file repeat differently", () => {
    const rows = buildEstimateImportRows(
      [
        draft({ rowNumber: 2 }),
        draft({ rowNumber: 3 }),
        draft({ rowNumber: 4, name: "Поклейка обоев" }),
        draft({ rowNumber: 5, name: "Поклейка обоев" }),
      ],
      [
        {
          id: "price-1",
          kind: "work",
          normalizedName: "укладка плитки",
          unit: "м²",
        },
      ],
    );

    expect(rows[0]).toMatchObject({
      status: "duplicate",
      existingPriceItemId: "price-1",
      duplicateOfRow: null,
    });
    expect(rows[1]).toMatchObject({
      status: "duplicate",
      existingPriceItemId: "price-1",
    });
    expect(rows[2]).toMatchObject({
      status: "ok",
      accepted: true,
      existingPriceItemId: null,
    });
    expect(rows[3]).toMatchObject({
      status: "duplicate",
      duplicateOfRow: 4,
      accepted: false,
    });
  });

  it("accepts an explicit zero price but not a missing one", () => {
    const [zero] = buildEstimateImportRows([draft({ price: "0" })], []);
    const [missing] = buildEstimateImportRows([draft({ price: "" })], []);

    expect(zero).toMatchObject({ status: "ok", priceMinor: 0, totalMinor: 0 });
    expect(missing).toMatchObject({ status: "error" });
  });
});

describe("local estimate file provider", () => {
  it("labels the header row and reports token usage without data rows", async () => {
    const provider = createLocalProvider();
    const parseEstimateFile = provider.parseEstimateFile;

    expect(parseEstimateFile).toBeTypeOf("function");

    const result = await parseEstimateFile!({
      format: "csv",
      headers: ["Наименование", "Ед.", "Кол-во", "Цена"],
    });

    if (result.supported === false) throw new Error(result.reason);

    expect(result).toMatchObject({
      columns: {
        name: 0,
        unit: 1,
        quantity: 2,
        price: 3,
        section: null,
        kind: null,
      },
      usage: {
        inputTokens: expect.any(Number),
        outputTokens: expect.any(Number),
      },
    });
    expect(result.usage.inputTokens).toBeGreaterThan(0);
  });
});
