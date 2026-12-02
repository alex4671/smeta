/**
 * What an upload may be. The browser's MIME type and the extension are only a
 * hint: the bytes decide. A .csv that is really a zip and a .xlsx that is
 * really text are refused before any parser sees them.
 */

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

export type ImportFormat = "csv" | "xlsx";

export type ImportFileCheck =
  | { ok: true; format: ImportFormat }
  | { ok: false; error: string };

const CSV_MIME_TYPES = new Set([
  "",
  "text/csv",
  "application/csv",
  "text/plain",
  "application/vnd.ms-excel",
  "application/octet-stream",
]);

const XLSX_MIME_TYPES = new Set([
  "",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/octet-stream",
]);

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;

export function isZipArchive(bytes: Uint8Array): boolean {
  return (
    bytes.length >= ZIP_MAGIC.length &&
    ZIP_MAGIC.every((byte, index) => bytes[index] === byte)
  );
}

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");

  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

/**
 * Never trust the client: name, declared MIME and content must agree. Returns
 * a sentence for the form instead of a thrown error.
 */
export function checkImportFile(input: {
  name: string;
  mime: string;
  bytes: Uint8Array;
}): ImportFileCheck {
  const extension = extensionOf(input.name);
  const mime = input.mime.trim().toLowerCase();

  if (extension !== "csv" && extension !== "xlsx") {
    return {
      ok: false,
      error: "Выберите файл с расширением .csv или .xlsx.",
    };
  }

  if (input.bytes.length === 0) {
    return { ok: false, error: "Файл пуст." };
  }

  if (input.bytes.length > IMPORT_MAX_BYTES) {
    return { ok: false, error: "Файл больше 5 МБ." };
  }

  if (extension === "xlsx") {
    if (!XLSX_MIME_TYPES.has(mime)) {
      return { ok: false, error: "Файл не похож на Excel." };
    }

    if (!isZipArchive(input.bytes)) {
      return {
        ok: false,
        error: "Файл не похож на Excel: ожидается книга .xlsx.",
      };
    }

    return { ok: true, format: "xlsx" };
  }

  if (!CSV_MIME_TYPES.has(mime)) {
    return { ok: false, error: "Файл не похож на CSV." };
  }

  if (isZipArchive(input.bytes)) {
    return {
      ok: false,
      error: "Файл похож на Excel, а не на CSV. Сохраните его как .xlsx.",
    };
  }

  return { ok: true, format: "csv" };
}
