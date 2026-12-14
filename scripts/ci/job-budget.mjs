#!/usr/bin/env bun
/**
 * Fail a job whose elapsed wall time exceeds the job budget. The first workflow
 * step writes CI_JOB_STARTED_MS into GITHUB_ENV.
 */
const argv = process.argv.slice(2);
const budgetIndex = argv.indexOf("--budget");
const budget = Number(budgetIndex >= 0 ? argv[budgetIndex + 1] : "35");
const started = Number(process.env.CI_JOB_STARTED_MS ?? Date.now());
const elapsed = (Date.now() - started) / 1000;

if (!Number.isFinite(budget) || budget <= 0) {
  console.error("job-budget: missing valid --budget");
  process.exit(2);
}
if (elapsed > budget) {
  console.error(
    `[budget] job took ${elapsed.toFixed(2)}s, over its ${budget}s budget`,
  );
  process.exit(1);
}
console.log(`[budget] job ${elapsed.toFixed(2)}s / ${budget}s`);
