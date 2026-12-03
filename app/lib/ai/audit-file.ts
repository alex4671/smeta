/**
 * The upload boundary of an estimate audit.
 *
 * Only what the project can honestly read is accepted: CSV and .xlsx. An old
 * .xls, a PDF and a photo have no parser here, so they get a plain sentence
 * and the page offers the text/table input instead. Nothing in this module
 * pretends to run OCR or a PDF extractor.
 */
import { isZipArchive } from "../price-list/import-file";

export const AUDIT_MAX_BYTES = 5 * 1024 * 1024;

export type AuditFileFormat = "csv" | "xlsx";

export const AUDIT_FILE_HELP =
  "CSV или Excel (.xlsx). Старый .xls, PDF и фото пока не распознаются: вставьте строки текстом или сохраните файл как .xlsx.";

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");

  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

export type AuditFileCheck =
  | { ok: true; format: AuditFileFormat }
  | { ok: false; error: string };

export function checkAuditFile(input: {
  name: string;
  bytes: Uint8Array;
}): AuditFileCheck {
  const extension = extensionOf(input.name);

  if (input.bytes.length === 0) {
    return { ok: false, error: "Файл пуст." };
  }

  if (input.bytes.length > AUDIT_MAX_BYTES) {
    return { ok: false, error: "Файл больше 5 МБ." };
  }

  if (extension === "xls") {
    return {
      ok: false,
      error:
        "Старый формат .xls пока не читается. Сохраните файл как .xlsx или вставьте строки текстом.",
    };
  }

  if (extension === "pdf") {
    return {
      ok: false,
      error:
        "PDF пока не распознаётся. Вставьте строки сметы текстом или загрузите CSV/XLSX — мы не имитируем распознавание.",
    };
  }

  if (
    [
      "jpg",
      "jpeg",
      "png",
      "webp",
      "heic",
      "gif",
      "bmp",
      "tif",
      "tiff",
    ].includes(extension)
  ) {
    return {
      ok: false,
      error:
        "Фото пока не распознаётся. Вставьте строки сметы текстом или загрузите CSV/XLSX — мы не имитируем распознавание.",
    };
  }

  if (extension === "xlsx") {
    if (!isZipArchive(input.bytes)) {
      return {
        ok: false,
        error: "Файл не похож на книгу Excel: ожидается .xlsx.",
      };
    }

    return { ok: true, format: "xlsx" };
  }

  if (extension === "csv") {
    if (isZipArchive(input.bytes)) {
      return {
        ok: false,
        error: "Файл похож на Excel, а не на CSV. Сохраните его как .xlsx.",
      };
    }

    return { ok: true, format: "csv" };
  }

  return {
    ok: false,
    error:
      "Поддерживаются CSV и .xlsx. Старый .xls, PDF и фото пока не распознаются.",
  };
}
