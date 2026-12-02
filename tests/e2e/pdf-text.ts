import { inflateSync } from "node:zlib";

/**
 * The plain text of a rendered estimate PDF, for the end-to-end journey.
 *
 * The test has to assert what the customer actually receives, and a PDF is a
 * binary container: the watermark is not a readable string in the bytes. This
 * helper inflates the page content stream and maps the subset font's glyph
 * ids back through the PDF's own ToUnicode CMap, which is exactly what a
 * reader does. It covers the single-page documents the estimate renderer
 * produces; a multi-page document would need the same loop over every page
 * object, and a missing font or page throws instead of returning "".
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
  const objectPattern = /(\d+) 0 obj\r?\n([\s\S]*?)endobj/g;
  let match: RegExpExecArray | null;

  while ((match = objectPattern.exec(pdf)) !== null) {
    const body = match[2];
    let stream: string | null = null;

    if (body.includes("stream")) {
      const streamStart = match.index + match[0].indexOf("stream") + 6;
      const contentStart =
        streamStart +
        (pdf.slice(streamStart, streamStart + 2) === "\r\n" ? 2 : 1);
      const contentEnd = pdf.indexOf("endstream", contentStart);

      stream = inflate(
        Buffer.from(pdf.slice(contentStart, contentEnd), "latin1"),
      );
    }

    objects.set(match[1], { body, stream });
  }

  return objects;
}

/** One font's glyph id -> Unicode character table. */
function readCMap(cmap: string): Map<string, string> {
  const table = new Map<string, string>();
  const block = cmap.match(/beginbfrange([\s\S]*?)endbfrange/);

  if (!block) throw new Error("PDF font has no ToUnicode ranges");

  const rangePattern = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g;
  let match: RegExpExecArray | null;

  while ((match = rangePattern.exec(block[1])) !== null) {
    const firstCode = parseInt(match[1], 16);
    const glyphs = [...match[3].matchAll(/<([0-9a-fA-F]+)>/g)].map(
      (entry) => entry[1],
    );

    glyphs.forEach((glyph, index) => {
      table.set(
        (firstCode + index).toString(16).padStart(4, "0"),
        String.fromCodePoint(parseInt(glyph, 16)),
      );
    });
  }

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

export function pdfText(body: Buffer): string {
  const pdf = body.toString("latin1");
  const objects = readObjects(pdf);
  const page = [...objects.values()].find((object) =>
    /\/Contents\s+\d+ 0 R/.test(object.body),
  );

  if (!page) throw new Error("PDF has no page object");

  const resourcesRef = page.body.match(/\/Resources\s+(\d+) 0 R/);
  const contentsRef = page.body.match(/\/Contents\s+(\d+) 0 R/);

  if (!resourcesRef || !contentsRef) {
    throw new Error("PDF page is missing its resources or contents");
  }

  const resources = objects.get(resourcesRef[1]);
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
