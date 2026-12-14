#!/usr/bin/env node
/**
 * `bun run verify` — the full gate: typecheck, lint, format, unit and E2E.
 *
 * The checks are independent, so the full run starts them together and waits
 * for E2E instead of running the fast checks first and E2E after them. The E2E
 * script builds the production bundle once and runs the suite as isolated
 * shards, so `build` stays inside the E2E check rather than being a separate
 * step.
 *
 * The build directory is removed before the checks start: `tsc` must not read
 * the previous run's emitted `.js`, and a shared `build/` is exactly what E2E
 * writes. `VERIFY_KEEP_BUILD=1` tells `pretypecheck` the clean already
 * happened, so it does not delete the build E2E is writing beside it.
 *
 * `scripts/verification.mjs stamp` runs after this exits 0, so a failed check
 * never writes the stamp.
 */
import { rmSync } from "node:fs";

import { report, runChecks } from "./check-runner.mjs";

const CHECKS = [
  { name: "typecheck", script: "typecheck" },
  { name: "lint", script: "lint" },
  { name: "format", script: "format:check" },
  { name: "unit", script: "test" },
  { name: "e2e", script: "test:e2e:sharded" },
];

rmSync("build", { recursive: true, force: true });

const started = Date.now();
// The full gate runs a single E2E shard by default: extra browsers turn
// correct actions into timing failures (see playwright.config.ts), and a
// one-shard run is reproducible where three are not. `bun run
// test:e2e:sharded` keeps the 3-local/2-CI default for a deliberate parallel
// run; set E2E_SHARDS to override either.
const results = await runChecks(CHECKS, {
  env: { VERIFY_KEEP_BUILD: "1", E2E_SHARDS: process.env.E2E_SHARDS ?? "1" },
});
const code = report(results);

if (code === 0) {
  console.log(
    `[verify] all checks passed in ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
}

process.exit(code);
