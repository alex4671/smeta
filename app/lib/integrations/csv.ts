import { formatAmountMinor } from "../utils/money";

/**
 * Google Sheets- and 1C-friendly CSV. The sheet importer is happiest with
 * UTF-8 (a BOM is added for Excel), a comma delimiter and CRLF. Cells are
 * quoted when they contain a comma, quote, CR/LF or leading/trailing space;
 * inner quotes are doubled. Amounts are decimal rubles with a dot, so a
 * spreadsheet reads them as numbers instead of text.
 */

export const ESTIMATE_CSV_COLUMNS = [
  "id",
  "title",
  "number",
  "status",
  "client",
  "object",
  "created_at",
  "total_rub",
] as const;

export type EstimateCsvRow = {
  id: string;
  title: string;
  number: string | null;
  status: string;
  clientName: string | null;
  objectName: string | null;
  createdAt: Date;
  totalMinor: number;
};

export function csvCell(value: string | null | undefined): string {
  const text = value ?? "";

  if (
    text.includes(",") ||
    text.includes('"') ||
    text.includes("\n") ||
    text.includes("\r") ||
    text !== text.trim()
  ) {
    return '"' + text.replaceAll('"', '""') + '"';
  }

  return text;
}

export function csvLine(cells: readonly (string | null | undefined)[]): string {
  return cells.map(csvCell).join(",");
}

/** The BOM makes Excel-on-Windows read Cyrillic; Sheets ignores it. */
export const CSV_BOM = "\uFEFF";

export function buildEstimateCsv(rows: readonly EstimateCsvRow[]): string {
  const lines = [
    csvLine(ESTIMATE_CSV_COLUMNS),
    ...rows.map((row) =>
      csvLine([
        row.id,
        row.title,
        row.number,
        row.status,
        row.clientName,
        row.objectName,
        row.createdAt.toISOString(),
        formatAmountMinor(row.totalMinor),
      ]),
    ),
  ];

  return CSV_BOM + lines.join("\r\n") + "\r\n";
}
