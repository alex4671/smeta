/**
 * The one place that knows about the .xlsx library.
 *
 * SheetJS's `xlsx` package is not maintained on npm any more, so the importer
 * uses ExcelJS, which is published and maintained. Everything outside this
 * file works with plain strings, so swapping the reader later touches only
 * this adapter. Only the first worksheet is read: a price list is one table,
 * and silently concatenating sheets would invent rows the user cannot see.
 */
import type { ImportSheet } from "./import-sheet";

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (value instanceof Date) return value.toISOString();

  if (typeof value === "object") {
    if ("text" in value && typeof value.text === "string") return value.text;

    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText
        .map((run: { text?: unknown }) =>
          typeof run.text === "string" ? run.text : "",
        )
        .join("");
    }

    if ("result" in value) return cellText(value.result);
  }

  return "";
}

function trimmedHeadersArray(headers: string[], width: number): string[] {
  const cells = Array.from({ length: width }, (_, index) =>
    (headers[index] ?? "").trim(),
  );

  while (cells.length > 0 && cells[cells.length - 1] === "") {
    cells.pop();
  }

  return cells;
}

/**
 * Every cell as text, including the first row. The estimate importer needs the
 * raw rows because an old estimate often carries a title above its header; the
 * price importer keeps using the first row as the header below.
 */
export async function readXlsxRows(bytes: Uint8Array): Promise<string[][]> {
  // ExcelJS is a large CommonJS graph. It is loaded only when an .xlsx is
  // actually parsed, so a CSV import and its tests never pay for it.
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();

  // ExcelJS types its input as an ArrayBuffer; a fresh copy avoids the
  // offset Node's pooled Buffer would otherwise carry.
  const data: ArrayBuffer = new Uint8Array(bytes).buffer;

  await workbook.xlsx.load(data as Parameters<typeof workbook.xlsx.load>[0]);

  const sheet = workbook.worksheets[0];

  if (!sheet) throw new Error("Книга не содержит ни одного листа.");

  const width = Math.max(sheet.columnCount, 1);
  const rows: string[][] = [];

  for (let number = 1; number <= sheet.rowCount; number += 1) {
    const row = sheet.getRow(number);
    const cells = Array.from({ length: width }, (_, index) =>
      cellText(row.getCell(index + 1).value),
    );

    // Blank rows are kept so a row number in the preview matches the row the
    // user sees in Excel; the readers skip them when they build their table.
    rows.push(cells);
  }

  return rows;
}

export async function readXlsxSheet(bytes: Uint8Array): Promise<ImportSheet> {
  const raw = await readXlsxRows(bytes);
  const [headerRow = [], ...rows] = raw;
  const width = Math.max(headerRow.length, 1);
  const headers = trimmedHeadersArray(headerRow, width);

  return {
    headers,
    rows: rows
      .filter(
        (cells) =>
          !cells
            .slice(0, Math.max(headers.length, 1))
            .every((cell) => cell === ""),
      )
      .map((cells) => cells.slice(0, width)),
  };
}
