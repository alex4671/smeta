#!/usr/bin/env bun
import { availableParallelism } from "node:os";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

import { discoverTestFiles } from "./discover.mjs";
import { planShards } from "./plan.mjs";
import { readTimings, writeTimings } from "./timings.mjs";

function arg(name, fallback) {
  const prefix = name + "=";
  const inline = process.argv.find((item) => item.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const shardSpec = arg("--shard", "1/1");
const [shard, shards] = shardSpec.split("/").map(Number);
if (
  !Number.isInteger(shard) ||
  !Number.isInteger(shards) ||
  shard < 1 ||
  shard > shards
) {
  console.error(`[e2e] invalid --shard ${shardSpec}`);
  process.exit(2);
}

const selectedPath = arg("--selected", "");
const timingsArgs = (arg("--timings", "") || "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);
const outTimings = arg("--out-timings", "");
const basePort = Number(arg("--base-port", process.env.E2E_PORT ?? "3100"));
// One browser plus the SSR server saturates two cores; two browsers on a
// 2-core runner made correct server actions hit assertion timeouts. Give each
// worker two cores so the suite stays deterministic.
const defaultWorkers = Math.max(1, Math.floor(availableParallelism() / 2));
const workers = Number(
  arg("--workers", process.env.E2E_WORKERS ?? defaultWorkers),
);

const allFiles = discoverTestFiles("e2e");
let candidates = allFiles;
if (selectedPath && existsSync(selectedPath)) {
  const selected = JSON.parse(readFileSync(selectedPath, "utf8"));
  if (!selected.full) {
    const allowed = new Set(allFiles);
    candidates = selected.files.filter((file) => allowed.has(file)).toSorted();
  }
}

const plan = planShards({
  kind: "e2e",
  files: candidates,
  timings: timingsArgs.join(",") || undefined,
  shards,
});
const selected = plan[shard - 1].files;
const coverageLabel =
  candidates.length === allFiles.length
    ? `full ${allFiles.length}/${allFiles.length}`
    : `selected ${candidates.length}/${allFiles.length}`;
console.log(
  `[e2e] shard ${shard}/${shards}: ${selected.length} files (~${(plan[shard - 1].weight / 1000).toFixed(1)}s), ` +
    `${workers} workers, coverage proof: ${coverageLabel} exactly once`,
);

if (selected.length === 0) {
  console.log("[e2e] no files for this shard; skipping build and tests");
  process.exit(0);
}

if (process.env.SKIP_E2E_BUILD !== "1") {
  console.log("[e2e] building production bundle...");
  const build = spawnSync(process.execPath, ["run", "build"], {
    stdio: "inherit",
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const port = basePort + shard - 1;
const outputDir = join("test-results", `port-${basePort}`, `shard-${shard}`);
const htmlDir = join("playwright-report", `port-${basePort}`, `shard-${shard}`);
const jsonFile = resolve(join(outputDir, "report.json"));
mkdirSync(outputDir, { recursive: true });

const playwrightCli = join(
  process.cwd(),
  "node_modules",
  "@playwright",
  "test",
  "cli.js",
);

const started = Date.now();
const run = spawnSync(
  process.env.NODE ?? "node",
  [playwrightCli, "test", ...selected],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      E2E_PORT: String(port),
      E2E_DATABASE_URL: `./data/e2e-${port}-shard-${shard}.db`,
      E2E_FORCE_NEW_SERVER: "1",
      E2E_WORKERS: String(workers),
      PLAYWRIGHT_OUTPUT_DIR: outputDir,
      PLAYWRIGHT_HTML_OUTPUT_DIR: htmlDir,
      PLAYWRIGHT_JSON_OUTPUT_FILE: jsonFile,
    },
  },
);
const seconds = (Date.now() - started) / 1000;

const merged = readTimings(timingsArgs);

if (existsSync(jsonFile)) {
  const report = JSON.parse(readFileSync(jsonFile, "utf8"));
  const fileMs = {};
  const executed = new Set();

  const collect = (suite, inheritedFile) => {
    const file = suite.file ?? inheritedFile;
    for (const spec of suite.specs ?? []) {
      const specFile = spec.file ?? file;
      if (!specFile) continue;
      let normalized = specFile.replaceAll("\\", "/");
      if (!normalized.startsWith("tests/")) {
        normalized = "tests/e2e/" + normalized.replace(/^tests\/e2e\//, "");
      }
      executed.add(normalized);
      let duration = 0;
      for (const test of spec.tests ?? []) {
        for (const result of test.results ?? []) {
          duration += result.duration ?? 0;
        }
      }
      fileMs[normalized] = (fileMs[normalized] ?? 0) + duration;
    }
    for (const child of suite.suites ?? []) collect(child, file);
  };
  for (const suite of report.suites ?? []) collect(suite, undefined);

  for (const file of selected) {
    if (!executed.has(file)) {
      console.error(
        `[e2e] coverage mismatch: ${file} was planned but not in Playwright's report`,
      );
      process.exit(1);
    }
  }
  for (const [file, ms] of Object.entries(fileMs)) {
    if (ms > 0) merged[file] = Math.round(ms);
  }
  if (outTimings) writeTimings(outTimings, merged);
  console.log(
    `[e2e] shard ${shard}/${shards} ran ${executed.size}/${selected.length} planned files`,
  );
} else if (run.status === 0) {
  console.error("[e2e] Playwright produced no JSON report");
  process.exit(1);
} else if (outTimings) {
  writeTimings(outTimings, merged);
}

if (run.status !== 0) process.exit(run.status ?? 1);
console.log(`[e2e] shard ${shard}/${shards} passed in ${seconds.toFixed(1)}s`);
