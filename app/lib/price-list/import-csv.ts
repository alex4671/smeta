/**
 * CSV import: a small RFC 4180 reader with quoting support.
 *
 * A price list exported from Excel is usually semicolon-separated and may be
 * windows-1251 instead of UTF-8, so the reader detects both instead of asking
 * the user to re-save the file. Quoted fields keep embedded delimiters,
 * newlines and doubled quotes.
 */

export type CsvDelimiter = "," | ";" | "\t";

const CANDIDATES: readonly CsvDelimiter[] = [",", ";", "\t"];

/** The first non-empty line is enough to tell a Russian Excel export apart. */
function firstLine(text: string): string {
  const line = text.split(/\r\n|\n|\r/, 1)[0] ?? "";

  return line;
}

function countOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let quoted = false;

  for (const character of line) {
    if (character === '"') {
      quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      count += 1;
    }
  }

  return count;
}

/** The delimiter that splits the first line into the most fields. */
export function detectCsvDelimiter(text: string): CsvDelimiter {
  const line = firstLine(text);
  let best: CsvDelimiter = ",";
  let bestCount = 0;

  for (const candidate of CANDIDATES) {
    const count = countOutsideQuotes(line, candidate);

    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }

  return best;
}

/**
 * Decode the uploaded bytes. A strict UTF-8 read is attempted first; a byte
 * sequence that is not valid UTF-8 is almost always a windows-1251 export
 * from a Russian Excel, so it is decoded that way rather than shown as a
 * field of replacement characters.
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  let text: string;

  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1251").decode(bytes);
  }

  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Parse the whole file. A trailing blank line is not a data row. */
export function parseCsv(text: string): {
  delimiter: CsvDelimiter;
  rows: string[][];
} {
  const delimiter = detectCsvDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  while (index < text.length) {
    const character = text[index]!;

    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }

        quoted = false;
        index += 1;
        continue;
      }

      field += character;
      index += 1;
      continue;
    }

    if (character === '"') {
      quoted = true;
      index += 1;
      continue;
    }

    if (character === delimiter) {
      endField();
      index += 1;
      continue;
    }

    if (character === "\r" || character === "\n") {
      endRow();

      index += character === "\r" && text[index + 1] === "\n" ? 2 : 1;
      continue;
    }

    field += character;
    index += 1;
  }

  endRow();

  while (
    rows.length > 0 &&
    rows[rows.length - 1]!.every((cell) => cell.trim() === "")
  ) {
    rows.pop();
  }

  return { delimiter, rows };
}
