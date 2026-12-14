#!/usr/bin/env bun
/**
 * Audit recent GitHub Actions runs: split every job into waiting, setup and
 * running, report p50/p95, and apply the CI budgets.
 *
 * Usage: bun scripts/ci/audit-runs.mjs [--limit=150] [--json=path]
 */
import { execFileSync } from "node:child_process";

const argv = process.argv.slice(2);
const limitArg = argv.find((arg) => arg.startsWith("--limit="));
const limit = Number(limitArg?.slice(8) ?? "150");
const jsonArg = argv.find((arg) => arg.startsWith("--json="));

const gh = (path) =>
  JSON.parse(
    execFileSync("gh", ["api", path], {
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    }),
  );

const runs = [];
for (let page = 1; runs.length < limit; page++) {
  const data = gh(
    `repos/{owner}/{repo}/actions/runs?per_page=100&page=${page}`,
  );
  if (!data.workflow_runs.length) break;
  runs.push(...data.workflow_runs);
  if (data.workflow_runs.length < 100) break;
}
runs.splice(limit);

const rows = [];
for (const run of runs) {
  const data = gh(
    `repos/{owner}/{repo}/actions/runs/${run.id}/jobs?per_page=100`,
  );
  for (const job of data.jobs) {
    const steps = job.steps ?? [];
    let setupMs = 0;
    let runningMs = 0;
    let runningStarted = false;
    for (const step of steps) {
      if (step.status !== "completed" || step.conclusion === "skipped")
        continue;
      const duration =
        step.started_at && step.completed_at
          ? new Date(step.completed_at) - new Date(step.started_at)
          : 0;
      const isRun =
        step.name === "Verify" ||
        step.name === "Run docker/build-push-action@v6" ||
        step.name === "Trigger Dokploy deploy";
      if (isRun) {
        runningStarted = true;
        runningMs += duration;
      } else if (!runningStarted) {
        setupMs += duration;
      }
    }
    const waitingMs =
      job.started_at && job.created_at
        ? new Date(job.started_at) - new Date(job.created_at)
        : 0;
    const totalMs =
      job.started_at && job.completed_at
        ? new Date(job.completed_at) - new Date(job.started_at)
        : 0;
    rows.push({
      workflow: run.name,
      job: job.name,
      conclusion: job.conclusion,
      waitingMs,
      setupMs,
      runningMs,
      totalMs,
    });
  }
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[index];
}

const groups = new Map();
for (const row of rows) {
  const key = `${row.workflow} / ${row.job}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(row);
}

const report = {};
for (const [key, group] of groups) {
  report[key] = {
    count: group.length,
    waiting: {
      p50: percentile(
        group.map((r) => r.waitingMs / 1000),
        50,
      ),
      p95: percentile(
        group.map((r) => r.waitingMs / 1000),
        95,
      ),
    },
    setup: {
      p50: percentile(
        group.map((r) => r.setupMs / 1000),
        50,
      ),
      p95: percentile(
        group.map((r) => r.setupMs / 1000),
        95,
      ),
    },
    running: {
      p50: percentile(
        group.map((r) => r.runningMs / 1000),
        50,
      ),
      p95: percentile(
        group.map((r) => r.runningMs / 1000),
        95,
      ),
    },
    total: {
      p50: percentile(
        group.map((r) => r.totalMs / 1000),
        50,
      ),
      p95: percentile(
        group.map((r) => r.totalMs / 1000),
        95,
      ),
    },
  };
}

if (jsonArg) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(jsonArg.slice(7), JSON.stringify(report, null, 2) + "\n");
}

const formatSeconds = (value) => (value == null ? "-" : `${value.toFixed(1)}s`);

console.log(`Audited ${runs.length} runs / ${rows.length} jobs`);
for (const [key, stats] of Object.entries(report)) {
  console.log(`\n${key} (n=${stats.count})`);
  for (const bucket of ["waiting", "setup", "running", "total"]) {
    console.log(
      `  ${bucket.padEnd(8)} p50=${formatSeconds(stats[bucket].p50)} p95=${formatSeconds(stats[bucket].p95)}`,
    );
  }
}

const budgets = [
  [
    "waiting p95",
    Math.max(...Object.values(report).map((r) => r.waiting.p95 ?? 0)),
    5,
  ],
  [
    "setup p95",
    Math.max(...Object.values(report).map((r) => r.setup.p95 ?? 0)),
    30,
  ],
  [
    "slowest job p95",
    Math.max(...Object.values(report).map((r) => r.total.p95 ?? 0)),
    120,
  ],
];
let failed = false;
for (const [label, value, budget] of budgets) {
  if (value > budget) {
    console.error(`[audit] ${label} ${value.toFixed(1)}s > ${budget}s`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
