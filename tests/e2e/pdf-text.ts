import { extractText } from "unpdf";

/**
 * The plain text of a rendered PDF, for the end-to-end journey.
 *
 * The tests assert what the customer actually receives, and a PDF is a binary
 * container. PDF.js (through unpdf) applies the document's own fonts and
 * ToUnicode maps exactly as a reader does, so the result does not depend on a
 * hand-written parser or on how a subset happened to order its glyphs.
 * Pages are joined in document order with a newline, so a test can read the
 * terms on page 2 as well as the estimate on page 1.
 */
export async function pdfText(body: Buffer): Promise<string> {
  const { text } = await extractText(new Uint8Array(body), {
    mergePages: true,
  });

  // PDF text items are separate runs: a footer or a sentence can arrive split
  // by line breaks. The assertions read the document, not its layout, so fold
  // every run of whitespace into one space.
  return text.replace(/\s+/g, " ").trim();
}
