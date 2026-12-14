#!/usr/bin/env bun
/**
 * One job, three checks. They run concurrently and every failure is listed
 * with its budget verdict instead of stopping at the first failure.
 */
import { spawn } from "node:child_process";

const CHECKS = [
  {
    name: "lint",
    args: ["lint", "--no-script", "--deny-warnings", "--threads=8", "."],
    budget: 1,
  },
  { name: "format", args: ["run", "--silent", "format:check"], budget: 1 },
  { name: "typecheck", args: ["run", "--silent", "typecheck"], budget: 5 },
];

function runCheck(check) {
  return new Promise((resolve) => {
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
      const cold = process.env.CI_CACHE_WARM === "false";
      resolve({
        ...check,
        code: code ?? 1,
        seconds,
        overBudget,
        ok: (code ?? 1) === 0 && (!overBudget || cold),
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

const results = await Promise.all(CHECKS.map(runCheck));
for (const result of results) {
  const status = result.ok ? "ok  " : "FAIL";
  const budget = result.overBudget
    ? ` OVER BUDGET (${result.budget}s)`
    : ` / ${result.budget}s`;
  console.log(
    `[checks] ${status} ${result.name.padEnd(9)} ${result.seconds.toFixed(2)}s${budget}`,
  );
}
const failed = results.filter((result) => !result.ok);
for (const result of failed) {
  console.error(`\n[checks] ${result.name} failed\n`);
  console.error(result.output.trimEnd());
}
process.exit(failed.length ? 1 : 0);
