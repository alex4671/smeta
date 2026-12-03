#!/usr/bin/env node
/**
 * `npm run verify:fast` — typecheck, lint, format check and unit tests.
 *
 * The four checks do not read each other's output, so they run at the same
 * time and the gate waits for the slowest one instead of summing them. Output
 * is buffered per check and replayed only on failure, so a parallel run never
 * interleaves two reports and a passing run stays one line per check.
 *
 * The exit code is the gate: any failing check fails the run. Checks are run
 * through their `npm run` scripts so there is still one definition of each.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fingerprint } from "./verify-fingerprint.mjs";

const CHECKS = [
  { name: "typecheck", script: "typecheck" },
  { name: "lint", script: "lint" },
  { name: "format", script: "format:check" },
  { name: "unit", script: "test" },
];

function run(check) {
  return new Promise((resolve) => {
    const started = Date.now();
    // One command string, not a command plus args: `shell` + an args array is
    // deprecated, and npm is a .cmd shim on Windows that a shell has to resolve.
    const child = spawn(`npm run --silent ${check.script}`, {
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let output = "";
    const collect = (chunk) => {
      output += chunk;
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    child.on("error", (error) => {
      resolve({
        ...check,
        code: 1,
        output: `${output}${error.message}\n`,
        seconds: (Date.now() - started) / 1000,
      });
    });

    child.on("close", (code) => {
      resolve({
        ...check,
        code: code ?? 1,
        output,
        seconds: (Date.now() - started) / 1000,
      });
    });
  });
}

const started = Date.now();
const results = await Promise.all(CHECKS.map(run));
const failed = results.filter((result) => result.code !== 0);

for (const result of results) {
  const seconds = result.seconds.toFixed(1).padStart(5);
  const status = result.code === 0 ? "ok  " : "FAIL";
  console.log(`[verify:fast] ${status} ${result.name.padEnd(9)} ${seconds}s`);
}

if (failed.length > 0) {
  for (const result of failed) {
    console.error(`\n[verify:fast] ${result.name} failed\n`);
    console.error(result.output.trimEnd());
  }

  console.error(
    `\n[verify:fast] ${failed.length} of ${results.length} checks failed`,
  );
  process.exit(1);
}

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
