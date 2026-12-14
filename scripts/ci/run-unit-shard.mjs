#!/usr/bin/env bun
import { availableParallelism } from "node:os";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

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
  console.error(`[unit] invalid --shard ${shardSpec}`);
  process.exit(2);
}

const selectedPath = arg("--selected", "");
const timingsArgs = (arg("--timings", "") || "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);
const outTimings = arg("--out-timings", "");
const workers = Number(
  arg("--workers", process.env.UNIT_WORKERS ?? availableParallelism()),
);

const allFiles = discoverTestFiles("unit");
let candidates = allFiles;
if (selectedPath && existsSync(selectedPath)) {
  const selected = JSON.parse(readFileSync(selectedPath, "utf8"));
  if (!selected.full) {
    const allowed = new Set(allFiles);
    candidates = selected.files.filter((file) => allowed.has(file)).toSorted();
  }
}

const plan = planShards({
  kind: "unit",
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
  `[unit] shard ${shard}/${shards}: ${selected.length} files (~${(plan[shard - 1].weight / 1000).toFixed(1)}s), ` +
    `${workers} workers, coverage proof: ${coverageLabel} exactly once`,
);

if (selected.length === 0) {
  console.log("[unit] no files for this shard; skipping");
  process.exit(0);
}

const merged = readTimings(timingsArgs);
if (outTimings) writeTimings(outTimings, merged);

const args = [
  "test",
  ...selected,
  "--isolate=modules",
  "--randomize",
  `--parallel=${workers}`,
  ...(outTimings ? [`--timings=${outTimings}`, "--update-timings"] : []),
];

const started = Date.now();
const result = spawnSync(process.execPath, args, {
  encoding: "utf8",
  maxBuffer: 128 * 1024 * 1024,
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
const seconds = (Date.now() - started) / 1000;

if (outTimings && existsSync(outTimings)) {
  const measured = readTimings([outTimings]);
  writeTimings(outTimings, { ...merged, ...measured });
}

const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
const summary = output.match(/Ran \d+ tests across (\d+) files?/);
if (
  result.status === 0 &&
  (!summary || Number(summary[1]) !== selected.length)
) {
  console.error(
    `[unit] coverage mismatch: planned ${selected.length} files, Bun ran ${summary?.[1] ?? "unknown"}`,
  );
  process.exit(1);
}

if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`[unit] shard ${shard}/${shards} passed in ${seconds.toFixed(1)}s`);
