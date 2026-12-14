import { readdirSync } from "node:fs";
import { join } from "node:path";

const KINDS = {
  unit: { dir: "tests/unit", suffix: ".test.ts" },
  e2e: { dir: "tests/e2e", suffix: ".spec.ts" },
};

export function discoverTestFiles(kind) {
  const config = KINDS[kind];
  if (!config) throw new Error(`unknown test kind: ${kind}`);

  const files = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(config.suffix)) {
        files.push(full.replaceAll("\\", "/"));
      }
    }
  };

  walk(config.dir);
  return files.toSorted();
}
