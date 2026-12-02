import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  decodeCsvBytes,
  detectCsvDelimiter,
  parseCsv,
} from "../../app/lib/price-list/import-csv";
import {
  IMPORT_MAX_BYTES,
  checkImportFile,
} from "../../app/lib/price-list/import-file";
import {
  IMPORT_TARGET_FIELDS,
  guessColumnMapping,
  sheetToDrafts,
  validateColumnMapping,
  type ColumnMapping,
} from "../../app/lib/price-list/import-sheet";

const XLSX_MAGIC = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("csv parsing", () => {
  it("reads quoted commas, doubled quotes and CRLF", () => {
    const parsed = parseCsv(
      'name,unit,price\r\n"Укладка, плитки",м²,"1200"\r\n"Плинтус ""ПВХ""",шт.,50\r\n',
    );

    expect(parsed.delimiter).toBe(",");
    expect(parsed.rows).toEqual([
      ["name", "unit", "price"],
      ["Укладка, плитки", "м²", "1200"],
      ['Плинтус "ПВХ"', "шт.", "50"],
    ]);
  });

  it("detects the semicolon a Russian Excel writes", () => {
    expect(detectCsvDelimiter("Название;Единица;Цена")).toBe(";");
    expect(detectCsvDelimiter("name\tunit\tprice")).toBe("\t");
    expect(detectCsvDelimiter("name,unit,price")).toBe(",");
  });

  it("ignores a trailing blank line and keeps empty cells", () => {
    const parsed = parseCsv("a;b;c\n1;;3\n\n");

    expect(parsed.rows).toEqual([
      ["a", "b", "c"],
      ["1", "", "3"],
    ]);
  });

  it("round-trips quoted text with any content", () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 40 }).filter((value) => !value.includes("\r")),
        (value) => {
          const csv = '"' + value.replaceAll('"', '""') + '",x\n';
          const parsed = parseCsv(csv);

          expect(parsed.rows[0]).toEqual([value, "x"]);
        },
      ),
    );
  });
});

describe("csv decoding", () => {
  it("strips the byte order mark", () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf]);
    const text = bytes("Название;Цена");
    const joined = new Uint8Array(withBom.length + text.length);

    joined.set(withBom);
    joined.set(text, withBom.length);

    expect(decodeCsvBytes(joined)).toBe("Название;Цена");
  });

  it("falls back to windows-1251 when the bytes are not UTF-8", () => {
    // «Цена» in windows-1251: Ц=D6, е=E5, н=ED, а=E0.
    const cp1251 = new Uint8Array([0xd6, 0xe5, 0xed, 0xe0]);

    expect(decodeCsvBytes(cp1251)).toBe("Цена");
  });
});

describe("uploaded file validation", () => {
  it("accepts a csv by extension and text content", () => {
    expect(
      checkImportFile({
        name: "Прайс.csv",
        mime: "text/csv",
        bytes: bytes("name;price\n"),
      }),
    ).toEqual({ ok: true, format: "csv" });
  });

  it("accepts an xlsx only when the bytes are a zip archive", () => {
    expect(
      checkImportFile({
        name: "Прайс.xlsx",
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        bytes: XLSX_MAGIC,
      }),
    ).toEqual({ ok: true, format: "xlsx" });
  });

  it("refuses a renamed csv that is really a zip", () => {
    const result = checkImportFile({
      name: "Прайс.csv",
      mime: "text/csv",
      bytes: XLSX_MAGIC,
    });

    expect(result.ok).toBe(false);
  });

  it("refuses a renamed zip that is not an xlsx extension", () => {
    const result = checkImportFile({
      name: "Прайс.xlsx",
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      bytes: bytes("name;price\n"),
    });

    expect(result.ok).toBe(false);
  });

  it("refuses an empty, oversized or unsupported file", () => {
    expect(
      checkImportFile({
        name: "a.csv",
        mime: "text/csv",
        bytes: new Uint8Array(),
      }).ok,
    ).toBe(false);
    expect(
      checkImportFile({
        name: "a.csv",
        mime: "text/csv",
        bytes: new Uint8Array(IMPORT_MAX_BYTES + 1),
      }).ok,
    ).toBe(false);
    expect(
      checkImportFile({
        name: "a.xls",
        mime: "application/vnd.ms-excel",
        bytes: XLSX_MAGIC,
      }).ok,
    ).toBe(false);
  });
});

const HEADERS = [
  "Наименование",
  "Ед. изм.",
  "Цена, ₽",
  "Себестоимость",
  "Категория",
  "Артикул",
  "Поставщик",
  "Вид",
];

describe("column mapping", () => {
  it("guesses Russian and English headers", () => {
    expect(guessColumnMapping(HEADERS)).toEqual({
      name: 0,
      unit: 1,
      price: 2,
      cost: 3,
      category: 4,
      sku: 5,
      supplier: 6,
      kind: 7,
    });
    expect(
      guessColumnMapping(["Name", "Unit", "Price", "Cost", "Category", "SKU"]),
    ).toMatchObject({
      name: 0,
      unit: 1,
      price: 2,
      cost: 3,
      category: 4,
      sku: 5,
    });
  });

  it("leaves an unknown column unmapped instead of guessing wrong", () => {
    const mapping = guessColumnMapping(["Что-то", "Ещё"]);

    expect(mapping.name).toBeNull();
    expect(mapping.unit).toBeNull();
  });

  it("does not assign one header to two fields", () => {
    const mapping = guessColumnMapping(["Цена", "Цена"]);

    expect(mapping.price).toBe(0);
    expect(mapping.cost).toBeNull();
  });

  it("requires a name and a unit column", () => {
    const mapping: ColumnMapping = {
      name: null,
      unit: null,
      price: 2,
      cost: null,
      category: null,
      sku: null,
      supplier: null,
      kind: null,
    };

    expect(validateColumnMapping(mapping, 3)).toMatchObject({ ok: false });
    expect(validateColumnMapping({ ...mapping, name: 0, unit: 1 }, 3)).toEqual({
      ok: true,
      value: { ...mapping, name: 0, unit: 1 },
    });
  });

  it("refuses an index outside the header row", () => {
    const mapping: ColumnMapping = {
      name: 0,
      unit: 1,
      price: 9,
      cost: null,
      category: null,
      sku: null,
      supplier: null,
      kind: null,
    };

    expect(validateColumnMapping(mapping, 3)).toMatchObject({ ok: false });
  });
});

describe("sheet to drafts", () => {
  const mapping = guessColumnMapping(HEADERS);

  it("maps cells by column and numbers data rows from two", () => {
    const drafts = sheetToDrafts(
      {
        headers: HEADERS,
        rows: [
          ["Укладка плитки", "м²", "1 200,50", "", "Плитка", "", "", ""],
          [
            "Керамогранит",
            "м²",
            "2500",
            "1800",
            "Плитка",
            "K-1",
            "Стройбаза",
            "",
          ],
        ],
      },
      mapping,
    );

    expect(drafts).toEqual([
      {
        rowNumber: 2,
        values: {
          name: "Укладка плитки",
          unit: "м²",
          price: "1 200,50",
          cost: "",
          category: "Плитка",
          sku: "",
          supplier: "",
          kind: "",
        },
      },
      {
        rowNumber: 3,
        values: {
          name: "Керамогранит",
          unit: "м²",
          price: "2500",
          cost: "1800",
          category: "Плитка",
          sku: "K-1",
          supplier: "Стройбаза",
          kind: "",
        },
      },
    ]);
  });

  it("skips rows whose mapped cells are all empty", () => {
    const drafts = sheetToDrafts(
      {
        headers: HEADERS,
        rows: [
          ["", "", "", "", "", "", "", ""],
          ["Поклейка обоев", "м²", "300", "", "", "", "", ""],
        ],
      },
      mapping,
    );

    expect(drafts.map((draft) => draft.rowNumber)).toEqual([3]);
  });

  it("keeps every target field present in a draft", () => {
    const drafts = sheetToDrafts(
      { headers: HEADERS, rows: [["Работа", "шт.", "1", "", "", "", "", ""]] },
      mapping,
    );

    const fields = Object.keys(drafts[0]!.values);

    expect(fields).toHaveLength(IMPORT_TARGET_FIELDS.length);
    expect(new Set(fields)).toEqual(new Set(IMPORT_TARGET_FIELDS));
  });
});
