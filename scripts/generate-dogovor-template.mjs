#!/usr/bin/env node
/**
 * Regenerate public/templates/dogovor-podryada.pdf.
 *
 * The contract is a TSX module rendered by the same @react-pdf pipeline the
 * product uses, so the committed PDF and the source cannot drift. The module
 * is loaded through Vite's SSR runner because Node cannot strip TSX here.
 *
 *   npm run template:dogovor
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const FIXED_PDF_DATE = "D:20261205000000Z";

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
  const { DOGOVOR_TEMPLATE_PDF_PATH, renderDogovorTemplatePdf } =
    await server.ssrLoadModule(
      "/app/lib/content/dogovor-template-pdf.server.tsx",
    );
  const target = resolve(root, DOGOVOR_TEMPLATE_PDF_PATH);
  const buffer = withFixedMetadata(await renderDogovorTemplatePdf());

  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, buffer);

  console.log(
    "Wrote " + DOGOVOR_TEMPLATE_PDF_PATH + " (" + buffer.byteLength + " bytes)",
  );
} finally {
  await server.close();
}
