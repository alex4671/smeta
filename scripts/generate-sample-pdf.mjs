#!/usr/bin/env node
/**
 * Regenerate public/smeta-sample.pdf from the landing fixture.
 *
 * The app modules are TypeScript and one of them is TSX, so the script loads
 * them through Vite's SSR module runner instead of asking Node to strip types.
 * That uses the same renderer the estimate PDF route uses.
 *
 *   npm run sample:pdf
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The renderer stamps the PDF info dictionary with the current time. A fixed
 * date keeps the committed file byte-stable across regenerations; the
 * replacement is the same length, so the xref offsets stay valid.
 */
const FIXED_PDF_DATE = "D:20261202000000Z";

const FIXED_PDF_ID =
  "/ID [<00000000000000000000000000000000> <00000000000000000000000000000000>]";

function withFixedMetadata(buffer) {
  return Buffer.from(
    buffer
      .toString("latin1")
      .replace(/D:\d{14}Z/g, FIXED_PDF_DATE)
      .replace(/\/ID \[<[0-9a-f]+> <[0-9a-f]+>\]/, FIXED_PDF_ID),
    "latin1",
  );
}

const server = await createServer({
  root,
  configFile: resolve(root, "vite.config.ts"),
  appType: "custom",
  logLevel: "warn",
  server: { middlewareMode: true },
});

try {
  const { LANDING_SAMPLE_PDF_PATH, renderLandingSamplePdf } =
    await server.ssrLoadModule("/app/lib/landing/sample-pdf.server.ts");
  const target = resolve(root, LANDING_SAMPLE_PDF_PATH);
  const buffer = withFixedMetadata(await renderLandingSamplePdf());

  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, buffer);

  console.log(`Wrote ${LANDING_SAMPLE_PDF_PATH} (${buffer.byteLength} bytes)`);
} finally {
  await server.close();
}
