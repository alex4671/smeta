import { describe, expect, it } from "vitest";

import {
  buildImportRows,
  cleanImportMoney,
  normalizeImportKind,
  type ExistingPriceItem,
} from "../../app/lib/price-list/import-rows";
import type {
  ImportDraft,
  ImportTargetField,
} from "../../app/lib/price-list/import-sheet";

function draft(
  rowNumber: number,
  values: Partial<Record<ImportTargetField, string>>,
): ImportDraft {
  return {
    rowNumber,
    values: {
      name: "",
      unit: "",
      price: "",
      cost: "",
      category: "",
      sku: "",
      supplier: "",
      kind: "",
      ...values,
    },
  };
}

const EXISTING: ExistingPriceItem[] = [
  {
    id: "item-1",
    kind: "work",
    normalizedName: "укладка плитки",
    unit: "м²",
  },
];

describe("import kind", () => {
  it("understands Russian and English values", () => {
    expect(normalizeImportKind("Работа")).toBe("work");
    expect(normalizeImportKind("РАБОТЫ")).toBe("work");
    expect(normalizeImportKind("material")).toBe("material");
    expect(normalizeImportKind("Материал")).toBe("material");
    expect(normalizeImportKind("  ")).toBeNull();
    expect(normalizeImportKind("услуга")).toBeNull();
  });
});

describe("import money", () => {
  it("cleans currency suffixes and keeps the parseable number", () => {
    expect(cleanImportMoney("1 200,50 ₽")).toBe("1 200,50");
    expect(cleanImportMoney("1200 руб.")).toBe("1200");
    expect(cleanImportMoney("")).toBe("");
  });
});

describe("import rows", () => {
  it("parses a valid row into a catalogue position", () => {
    const [row] = buildImportRows(
      [
        draft(2, {
          name: "  Укладка плитки ",
          unit: "м²",
          price: "1 200,50 ₽",
          cost: "700",
          category: " Плитка ",
          sku: " A-1 ",
          supplier: " Стройбаза ",
          kind: "Работа",
        }),
      ],
      [],
      "work",
    );

    expect(row).toEqual({
      rowNumber: 2,
      status: "ok",
      input: {
        kind: "work",
        name: "Укладка плитки",
        unit: "м²",
        priceMinor: 120_050,
        costMinor: 70_000,
        category: "Плитка",
        sku: "A-1",
        supplier: "Стройбаза",
      },
      error: null,
      existingItemId: null,
      duplicateOfRow: null,
    });
  });

  it("uses the chosen default kind when the file has no kind column", () => {
    const [row] = buildImportRows(
      [draft(2, { name: "Керамогранит", unit: "м²", price: "2500" })],
      [],
      "material",
    );

    expect(row?.input?.kind).toBe("material");
  });

  it("reads an empty price as zero instead of failing the row", () => {
    const [row] = buildImportRows(
      [draft(2, { name: "Плинтус", unit: "шт." })],
      [],
      "work",
    );

    expect(row).toMatchObject({
      status: "ok",
      input: { priceMinor: 0, costMinor: 0 },
    });
  });

  it("lists an invalid row with its number and reason", () => {
    const rows = buildImportRows(
      [
        draft(2, { name: "", unit: "м²", price: "1" }),
        draft(3, { name: "Обои", unit: "рулон", price: "не число" }),
        draft(4, { name: "Работа", unit: "", price: "1" }),
        draft(5, { name: "Стяжка", unit: "м²", price: "1" }),
      ],
      [],
      "work",
    );

    expect(rows.map((row) => row.status)).toEqual([
      "error",
      "error",
      "error",
      "ok",
    ]);
    expect(rows[0]).toMatchObject({
      rowNumber: 2,
      error: "Укажите название позиции.",
      input: null,
    });
    expect(rows[1]).toMatchObject({
      rowNumber: 3,
      error: "Цена — число в рублях до двух знаков после запятой.",
    });
    expect(rows[2]).toMatchObject({
      rowNumber: 4,
      error: "Укажите единицу измерения.",
    });
  });

  it("rejects a kind it does not know", () => {
    const [row] = buildImportRows(
      [draft(2, { name: "Работа", unit: "шт.", price: "1", kind: "услуга" })],
      [],
      "work",
    );

    expect(row).toMatchObject({
      status: "error",
      error: "Вид позиции: работа или материал.",
    });
  });

  it("marks a row that repeats the catalogue as a duplicate", () => {
    const [row] = buildImportRows(
      [
        draft(2, {
          name: "  укладка   ПЛИТКИ ",
          unit: "м²",
          price: "1300",
          kind: "work",
        }),
      ],
      EXISTING,
      "work",
    );

    expect(row).toMatchObject({
      status: "duplicate",
      existingItemId: "item-1",
      duplicateOfRow: null,
      input: { name: "укладка   ПЛИТКИ", priceMinor: 130_000 },
    });
  });

  it("keeps a different unit or kind apart", () => {
    const rows = buildImportRows(
      [
        draft(2, { name: "Укладка плитки", unit: "шт.", price: "1" }),
        draft(3, {
          name: "Укладка плитки",
          unit: "м²",
          price: "1",
          kind: "material",
        }),
      ],
      EXISTING,
      "work",
    );

    expect(rows.map((row) => row.status)).toEqual(["ok", "ok"]);
  });

  it("marks a repeated row inside the file and points at the first one", () => {
    const rows = buildImportRows(
      [
        draft(2, { name: "Поклейка обоев", unit: "м²", price: "300" }),
        draft(3, { name: " поклейка ОБОЕВ ", unit: "м²", price: "350" }),
      ],
      [],
      "work",
    );

    expect(rows[0]).toMatchObject({ status: "ok", duplicateOfRow: null });
    expect(rows[1]).toMatchObject({
      status: "duplicate",
      existingItemId: null,
      duplicateOfRow: 2,
    });
  });

  it("does not let an invalid row reserve a key", () => {
    const rows = buildImportRows(
      [
        draft(2, { name: "Поклейка обоев", unit: "м²", price: "плохо" }),
        draft(3, { name: "Поклейка обоев", unit: "м²", price: "300" }),
      ],
      [],
      "work",
    );

    expect(rows.map((row) => row.status)).toEqual(["error", "ok"]);
  });
});
