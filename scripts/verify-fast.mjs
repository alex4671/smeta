#!/usr/bin/env node
/**
 * `bun run verify:fast` — typecheck, lint, format check and unit tests.
 *
 * The pre-commit hook and the edit loop use this. `bun run verify` adds the
 * production build, the E2E suite and the commit stamp.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { report, runChecks } from "./check-runner.mjs";
import { fingerprint } from "./verify-fingerprint.mjs";

const CHECKS = [
  { name: "typecheck", script: "typecheck" },
  { name: "lint", script: "lint" },
  { name: "format", script: "format:check" },
  { name: "unit", script: "test" },
];

const started = Date.now();
const results = await runChecks(CHECKS);
const code = report(results, "verify:fast");

if (code !== 0) process.exit(code);

// Record the tree so the pre-commit hook does not repeat the same four checks
// when the agent already ran them a moment ago. This is not the full gate: it
// only skips duplicate fast work, never the build or the E2E suite.
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const stampDir = join(root, ".verify");
mkdirSync(stampDir, { recursive: true });
writeFileSync(
  join(stampDir, "fast.json"),
  JSON.stringify(
    {
      verifiedAt: new Date().toISOString(),
      fingerprint: fingerprint(root),
      checks: results.map((result) => result.name),
    },
    null,
    2,
  ) + "\n",
);

console.log(
  `[verify:fast] all checks passed in ${((Date.now() - started) / 1000).toFixed(1)}s`,
);
