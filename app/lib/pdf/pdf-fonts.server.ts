import { resolve } from "node:path";

import { Font } from "@react-pdf/renderer";

/**
 * Font registration shared by every server-side document. @react-pdf keeps one
 * process-wide font registry, so registering the same family twice is an
 * error; this module is the single place that does it.
 *
 * Fonts are committed in assets/fonts and copied into the runtime image; the
 * directory can be overridden with PDF_FONT_DIR for tests or a different
 * deployment layout.
 */
export const PDF_FONT_FAMILY = "NotoSans";
export const PDF_FONT_DIR = resolve(process.env.PDF_FONT_DIR ?? "assets/fonts");

Font.register({
  family: PDF_FONT_FAMILY,
  fonts: [
    {
      src: resolve(PDF_FONT_DIR, "NotoSans-Regular.ttf"),
      fontWeight: "normal",
    },
    { src: resolve(PDF_FONT_DIR, "NotoSans-Bold.ttf"), fontWeight: "bold" },
  ],
});

// Cyrillic words are not hyphenated by the default callback, and a single very
// long word would overflow a cell. Split only words that cannot fit the widest
// column; normal words stay whole.
Font.registerHyphenationCallback((word) => {
  // A hyphen inserted into a link makes it unusable when the customer copies
  // it. Links are left whole and shrink instead of wrapping mid-token.
  if (word.startsWith("http") || word.includes("/s/")) return [word];

  if (word.length <= 24) return [word];

  const chunks: string[] = [];

  for (let index = 0; index < word.length; index += 24) {
    chunks.push(word.slice(index, index + 24));
  }

  return chunks;
});
