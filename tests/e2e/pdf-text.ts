import { inflateSync } from "node:zlib";

/**
 * The plain text of a rendered estimate PDF, for the end-to-end journey.
 *
 * The test has to assert what the customer actually receives, and a PDF is a
 * binary container: the watermark is not a readable string in the bytes. This
 * helper inflates each page's content stream and maps the subset font's glyph
 * ids back through the PDF's own ToUnicode CMap, which is exactly what a
 * reader does. Pages are joined in document order with a newline, so a test can
 * read the terms on page 2 as well as the estimate on page 1. A missing font or
 * page throws instead of returning "".
 */

type PdfObject = { body: string; stream: string | null };

function inflate(chunk: Buffer): string | null {
  try {
    return inflateSync(chunk).toString("latin1");
  } catch {
    return null;
  }
}

function readObjects(pdf: string): Map<string, PdfObject> {
  const objects = new Map<string, PdfObject>();
  let cursor = 0;

  while (cursor < pdf.length) {
    const header = /(\d+) 0 obj\b/.exec(pdf.slice(cursor));

    if (!header) break;

    const headerStart = cursor + header.index;
    const bodyStart = headerStart + header[0].length;
    const streamAt = pdf.indexOf("stream", bodyStart);
    const endobjAt = pdf.indexOf("endobj", bodyStart);

    if (endobjAt === -1) break;

    // A compressed stream can contain the bytes "endobj" or even a fake object
    // header. Bracket it by "endstream" first, otherwise the next match starts
    // inside binary data and pairs fonts with the wrong CMap.
    if (streamAt !== -1 && streamAt < endobjAt) {
      const contentStart =
        streamAt +
        6 +
        (pdf.slice(streamAt + 6, streamAt + 8) === "\r\n" ? 2 : 1);
      // Prefer the declared length: compressed bytes may themselves contain
      // the word "endstream", and searching for it would cut the stream short.
      const dictionary = pdf.slice(bodyStart, streamAt);
      const declared = dictionary.match(/\/Length\s+(\d+)(?![\s\d]*\d+\s+R)/);
      const marker = pdf.indexOf("endstream", contentStart);
      const contentEnd = declared ? contentStart + Number(declared[1]) : marker;

      if (contentEnd <= contentStart || contentEnd > pdf.length) {
        throw new Error("PDF stream has no endstream");
      }

      const endobjAfterStream = pdf.indexOf(
        "endobj",
        Math.max(contentEnd, marker + 9),
      );

      if (endobjAfterStream === -1) {
        throw new Error("PDF stream object has no endobj");
      }

      objects.set(header[1], {
        body: pdf.slice(bodyStart, contentEnd),
        stream: inflate(
          Buffer.from(pdf.slice(contentStart, contentEnd), "latin1"),
        ),
      });

      cursor = endobjAfterStream + 6;
      continue;
    }

    objects.set(header[1], {
      body: pdf.slice(bodyStart, endobjAt),
      stream: null,
    });

    cursor = endobjAt + 6;
  }

  return objects;
}

/** Decode a UTF-16BE hex string; most glyphs are one BMP code unit. */
function hexToUnicode(hex: string): string {
  let value = "";

  for (let index = 0; index < hex.length; index += 4) {
    value += String.fromCharCode(parseInt(hex.slice(index, index + 4), 16));
  }

  return value;
}

/** One font's glyph id -> Unicode character table. */
function readCMap(cmap: string): Map<string, string> {
  const table = new Map<string, string>();

  // Single mappings. Subsetting creates these as soon as a font has a glyph
  // that does not sit inside a contiguous range.
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const entry of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g,
    )) {
      table.set(entry[1].padStart(4, "0"), hexToUnicode(entry[2]));
    }
  }

  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    // <start> <end> [<dest> ...] — one destination per source code.
    for (const range of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g,
    )) {
      const firstCode = parseInt(range[1], 16);
      const glyphs = [...range[3].matchAll(/<([0-9a-fA-F]+)>/g)].map(
        (entry) => entry[1],
      );

      glyphs.forEach((glyph, index) => {
        table.set(
          (firstCode + index).toString(16).padStart(4, "0"),
          hexToUnicode(glyph),
        );
      });
    }

    // <start> <end> <dest> — consecutive code points from dest. Array
    // entries are themselves three consecutive hex strings, so remove the
    // array ranges first; otherwise their glyph list looks like a range.
    const withoutArrays = block[1].replace(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[[\s\S]*?\]/g,
      "",
    );

    for (const range of withoutArrays.matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g,
    )) {
      const firstCode = parseInt(range[1], 16);
      const lastCode = parseInt(range[2], 16);
      const destination = parseInt(range[3], 16);

      for (let code = firstCode; code <= lastCode; code += 1) {
        table.set(
          code.toString(16).padStart(4, "0"),
          String.fromCodePoint(destination + code - firstCode),
        );
      }
    }
  }

  if (table.size === 0) throw new Error("PDF font has no ToUnicode map");

  return table;
}

function decodeHex(
  hex: string,
  cmap: Map<string, string>,
  out: string[],
): void {
  for (let index = 0; index < hex.length; index += 4) {
    out.push(cmap.get(hex.slice(index, index + 4)) ?? "?");
  }
}

function readFonts(
  resources: PdfObject,
  objects: Map<string, PdfObject>,
): Map<string, Map<string, string>> {
  const fonts = new Map<string, Map<string, string>>();
  const fontBlock = resources.body.match(/\/Font\s*<<([\s\S]*?)>>/);

  if (!fontBlock) throw new Error("PDF page has no font resources");

  for (const entry of fontBlock[1].matchAll(/\/(F\d+)\s+(\d+) 0 R/g)) {
    const font = objects.get(entry[2]);
    const toUnicode = font?.body.match(/\/ToUnicode\s+(\d+) 0 R/);

    if (!font || !toUnicode) {
      throw new Error("PDF font has no ToUnicode map");
    }

    const cmap = objects.get(toUnicode[1]);

    if (!cmap?.stream) throw new Error("PDF ToUnicode stream is missing");

    fonts.set(entry[1], readCMap(cmap.stream));
  }

  return fonts;
}

function resourcesOf(
  page: PdfObject,
  objects: Map<string, PdfObject>,
): PdfObject | null {
  const direct = page.body.match(/\/Resources\s+(\d+) 0 R/);

  if (direct) return objects.get(direct[1]) ?? null;

  // A page object may inherit resources from its parent pages node.
  const parent = page.body.match(/\/Parent\s+(\d+) 0 R/);

  if (!parent) return null;

  const inherited = objects
    .get(parent[1])
    ?.body.match(/\/Resources\s+(\d+) 0 R/);

  return inherited ? (objects.get(inherited[1]) ?? null) : null;
}

function pageText(page: PdfObject, objects: Map<string, PdfObject>): string {
  const contentsRef = page.body.match(/\/Contents\s+(\d+) 0 R/);

  if (!contentsRef) {
    throw new Error("PDF page is missing its contents");
  }

  const resources = resourcesOf(page, objects);
  const content = objects.get(contentsRef[1])?.stream;

  if (!resources || !content) {
    throw new Error("PDF page resources or content stream are missing");
  }

  const fonts = readFonts(resources, objects);
  const text: string[] = [];
  let cmap = new Map<string, string>();
  const operator =
    /\/(F\d+)\s+[\d.]+\s+Tf|\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj/g;
  let match: RegExpExecArray | null;

  while ((match = operator.exec(content)) !== null) {
    if (match[1]) {
      cmap = fonts.get(match[1]) ?? new Map<string, string>();
      continue;
    }

    if (match[2]) {
      for (const glyph of match[2].matchAll(/<([0-9a-fA-F]+)>/g)) {
        decodeHex(glyph[1], cmap, text);
      }
      continue;
    }

    decodeHex(match[3], cmap, text);
  }

  return text.join("");
}

export function pdfText(body: Buffer): string {
  const pdf = body.toString("latin1");
  const objects = readObjects(pdf);
  const pages: [string, PdfObject][] = [];

  // The object map is in file order, but a page tree may write parents after
  // children. Insert by object number so the text follows the document order.
  for (const entry of objects.entries()) {
    const [, object] = entry;

    if (
      !/\/Type\s*\/Page\b/.test(object.body) ||
      !/\/Contents\s+\d+ 0 R/.test(object.body)
    ) {
      continue;
    }

    const index = pages.findIndex(([id]) => Number(id) > Number(entry[0]));

    if (index === -1) pages.push(entry);
    else pages.splice(index, 0, entry);
  }

  if (pages.length === 0) throw new Error("PDF has no page object");

  return pages.map(([, page]) => pageText(page, objects)).join("\n");
}
