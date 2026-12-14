#!/usr/bin/env node
/**
 * `bun run typecheck` — generate route types when they can be stale, then `bun check`.
 *
 * `react-router typegen` walks the route tree and rewrites
 * `.react-router/types`. Its output only depends on the route files and the
 * route config, so a content fingerprint lets a run whose routes did not change
 * skip the walk and go straight to `tsc`. `tsc` itself is incremental (the
 * build info lives under `node_modules/.cache`), which turns a warm typecheck
 * into a one-second check.
 *
 * The fingerprint covers the generated input, not the generated output: if it
 * misses a dependency, route types could be stale and `tsc` would judge the
 * wrong signature. Keep the roots below in step with what `flatRoutes()`
 * reads.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const CACHE_DIR = join("node_modules", ".cache");
const CACHE_PATH = join(CACHE_DIR, "typegen.json");
const TYPES_DIR = join(".react-router", "types");
const FIXED_INPUTS = [
  "app/routes.ts",
  "react-router.config.ts",
  "vite.config.ts",
];
const ROUTE_DIR = "app/routes";

function routeFiles(directory) {
  const files = [];

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...routeFiles(path));
    else files.push(path);
  }

  return files.toSorted();
}

function fingerprint() {
  const hash = createHash("sha256");

  for (const input of FIXED_INPUTS) {
    hash.update(input);
    hash.update(readFileSync(input));
  }

  for (const file of routeFiles(ROUTE_DIR)) {
    hash.update(file);
    hash.update(readFileSync(file));
  }

  return hash.digest("hex");
}

function run(args) {
  return spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;
}

const current = fingerprint();
const cached = (() => {
  try {
    return JSON.parse(readFileSync(CACHE_PATH, "utf8")).fingerprint;
  } catch {
    return undefined;
  }
})();

if (cached !== current || !existsSync(TYPES_DIR)) {
  if (run(["x", "react-router", "typegen"]) !== 0) process.exit(1);
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(
    CACHE_PATH,
    JSON.stringify({ fingerprint: current }, null, 2) + "\n",
  );
}

process.exit(run(["check", "--no-script", "-i"]));
