#!/usr/bin/env bun
/**
 * Run one command and fail when it exceeds its budget, even if it succeeded.
 *
 * Usage: bun scripts/ci/budget.mjs --label lint --budget 1 -- bun run lint
 */
import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
let label = "command";
let budget = undefined;
let separator = argv.indexOf("--");

for (let index = 0; index < argv.length; index++) {
  const arg = argv[index];
  if (arg === "--") break;
  if (arg === "--label") label = argv[++index];
  else if (arg === "--budget") budget = Number(argv[++index]);
  else if (arg.startsWith("--label=")) label = arg.slice(8);
  else if (arg.startsWith("--budget=")) budget = Number(arg.slice(9));
}

if (separator === -1 || separator === argv.length - 1) {
  console.error("budget: expected -- <command> [args...]");
  process.exit(2);
}
if (!Number.isFinite(budget) || budget <= 0) {
  console.error("budget: --budget must be a positive number of seconds");
  process.exit(2);
}

const command = argv[separator + 1];
const args = argv.slice(separator + 2);
const started = process.hrtime.bigint();
const result = spawnSync(command, args, {
  stdio: "inherit",
  shell: process.platform === "win32",
});
const seconds = Number(process.hrtime.bigint() - started) / 1e9;

if (seconds > budget) {
  const cold = process.env.CI_CACHE_WARM === "false";
  console.error(
    `[budget] ${label} took ${seconds.toFixed(2)}s, over its ${budget}s budget` +
      (cold ? " (cold-cache bootstrap; not failing)" : ""),
  );
  if (!cold) process.exit(1);
}

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

console.log(`[budget] ${label} ${seconds.toFixed(2)}s / ${budget}s`);
process.exit(result.status ?? 1);
