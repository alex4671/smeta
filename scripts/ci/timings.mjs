import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const DEFAULT_WEIGHT_MS = { unit: 1500, e2e: 12000 };

export function readTimings(paths) {
  const files = {};

  for (const path of paths.filter(Boolean)) {
    if (!existsSync(path)) continue;

    let parsed;
    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      continue;
    }

    const entries = Array.isArray(parsed)
      ? Object.fromEntries(parsed.map((row) => [row.file, row.ms]))
      : (parsed.files ?? parsed);

    for (const [file, ms] of Object.entries(entries)) {
      if (typeof ms === "number" && Number.isFinite(ms) && ms > 0) {
        files[file.replaceAll("\\", "/")] = Math.round(ms);
      }
    }
  }

  return files;
}

export function writeTimings(path, files) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ version: 1, files }, null, 2) + "\n");
}
