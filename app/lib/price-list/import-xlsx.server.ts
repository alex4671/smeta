/**
 * The one place that knows about the .xlsx library.
 *
 * SheetJS's `xlsx` package is not maintained on npm any more, so the importer
 * uses ExcelJS, which is published and maintained. Everything outside this
 * file works with plain strings, so swapping the reader later touches only
 * this adapter. Only the first worksheet is read: a price list is one table,
 * and silently concatenating sheets would invent rows the user cannot see.
 */
import type ExcelJS from "exceljs";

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

function trimmedHeaders(row: ExcelJS.Row, width: number): string[] {
  const headers = Array.from({ length: width }, (_, index) =>
    cellText(row.getCell(index + 1).value).trim(),
  );

  while (headers.length > 0 && headers[headers.length - 1] === "") {
    headers.pop();
  }

  return headers;
}

export async function readXlsxSheet(bytes: Uint8Array): Promise<ImportSheet> {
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
  const headers = trimmedHeaders(sheet.getRow(1), width);
  const rows: string[][] = [];

  for (let number = 2; number <= sheet.rowCount; number += 1) {
    const row = sheet.getRow(number);
    const cells = Array.from({ length: width }, (_, index) =>
      cellText(row.getCell(index + 1).value),
    );

    if (
      cells.slice(0, Math.max(headers.length, 1)).every((cell) => cell === "")
    ) {
      continue;
    }

    rows.push(cells);
  }

  return { headers, rows };
}
