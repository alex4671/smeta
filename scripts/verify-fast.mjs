#!/usr/bin/env bun
/**
 * Local fast gate: lint, format check, typecheck and the unit tests the diff
 * can reach run concurrently. With no base (or no diff) the full unit suite
 * runs. CI uses the same selector, so pre-push matches PR feedback.
 */
import { execFileSync, spawn } from "node:child_process";
import { availableParallelism } from "node:os";

import { discoverTestFiles } from "./ci/discover.mjs";
import { selectTests } from "./ci/select-tests.mjs";

function git(args) {
  try {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function localUnitFiles() {
  const allFiles = discoverTestFiles("unit");
  const base = process.env.SELECTION_BASE || "origin/main";
  const mergeBase = git(["merge-base", "HEAD", base]);
  if (!mergeBase) return allFiles;
  const changed = git(["diff", "--name-only", mergeBase, "HEAD"])
    .split(/\r?\n/)
    .filter(Boolean);
  if (changed.length === 0) return allFiles;
  const selected = selectTests({ kind: "unit", changed, allFiles });
  console.log(
    `[verify:fast] unit selection: ${selected.full ? "full suite" : `${selected.files.length}/${allFiles.length} files`}` +
      (selected.reasons.length ? ` (${selected.reasons.join("; ")})` : ""),
  );
  return selected.files;
}

const unitFiles = localUnitFiles();
const workers = Number(
  process.env.UNIT_WORKERS ?? Math.max(1, availableParallelism()),
);

const checks = [
  { name: "lint", args: ["run", "--silent", "lint"], budget: 1 },
  { name: "format", args: ["run", "--silent", "format:check"], budget: 1 },
  { name: "typecheck", args: ["run", "--silent", "typecheck"], budget: 5 },
  {
    name: "unit",
    args: [
      "test",
      ...unitFiles,
      "--isolate=modules",
      "--randomize",
      `--parallel=${workers}`,
      "--only-failures",
    ],
    budget: 30,
    skip: unitFiles.length === 0,
  },
];

function runCheck(check) {
  return new Promise((resolve) => {
    if (check.skip) {
      resolve({
        ...check,
        code: 0,
        seconds: 0,
        overBudget: false,
        ok: true,
        output: "",
      });
      return;
    }
    const started = process.hrtime.bigint();
    const child = spawn(process.execPath, check.args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      const overBudget = seconds > check.budget;
      resolve({
        ...check,
        code: code ?? 1,
        seconds,
        overBudget,
        ok: (code ?? 1) === 0 && !overBudget,
        output,
      });
    });
    child.on("error", (error) => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      resolve({
        ...check,
        code: 1,
        seconds,
        overBudget: false,
        ok: false,
        output: error.message + "\n",
      });
    });
  });
}

const started = Date.now();
const results = await Promise.all(checks.map(runCheck));
const failed = results.filter((result) => !result.ok);

for (const result of results) {
  const status = result.ok ? "ok  " : "FAIL";
  const budget = result.overBudget
    ? ` OVER BUDGET (${result.budget}s)`
    : ` / ${result.budget}s`;
  console.log(
    `[verify:fast] ${status} ${result.name.padEnd(9)} ${result.seconds.toFixed(2)}s${budget}`,
  );
}
for (const result of failed) {
  console.error(`\n[verify:fast] ${result.name} failed\n`);
  console.error(result.output.trimEnd());
}

if (failed.length) process.exit(1);
console.log(
  `[verify:fast] all checks passed in ${((Date.now() - started) / 1000).toFixed(1)}s`,
);
