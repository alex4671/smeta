/**
 * The server half of the audit upload boundary: the only place that loads the
 * .xlsx reader and turns CSV/XLSX rows into the normalized table.
 */
import { decodeCsvBytes, parseCsv } from "../price-list/import-csv";
import { parseAuditTable, type AuditTableResult } from "./audit";
import { checkAuditFile } from "./audit-file";

export async function parseAuditUpload(input: {
  name: string;
  bytes: Uint8Array;
  title?: string;
}): Promise<AuditTableResult> {
  const checked = checkAuditFile({ name: input.name, bytes: input.bytes });

  if (!checked.ok) {
    return { ok: false, error: checked.error, lineErrors: [] };
  }

  try {
    if (checked.format === "xlsx") {
      // ExcelJS is a large CommonJS graph; load it only for a real .xlsx.
      const { readXlsxSheet } =
        await import("../price-list/import-xlsx.server");
      const sheet = await readXlsxSheet(input.bytes);

      return parseAuditTable(sheet.headers, sheet.rows, {
        title: input.title,
        fileName: input.name,
        source: "xlsx",
      });
    }

    const text = decodeCsvBytes(input.bytes);
    const parsed = parseCsv(text);
    const [headers = [], ...rows] = parsed.rows;

    return parseAuditTable(headers, rows, {
      title: input.title,
      fileName: input.name,
      source: "csv",
    });
  } catch {
    return {
      ok: false,
      error:
        "Не удалось прочитать файл. Проверьте, что это CSV или .xlsx с заголовками колонок.",
      lineErrors: [],
    };
  }
}
