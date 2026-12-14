#!/usr/bin/env bun
/**
 * Restore the per-file timings the last full run on main recorded. Falls back
 * to the committed baseline when this is a local run or main has no artifact
 * yet. The merged file is passed to every shard planner.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { readTimings, writeTimings } from "./timings.mjs";

function walk(directory) {
  if (!existsSync(directory)) return [];
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else if (entry.name.endsWith(".json")) found.push(full);
  }
  return found;
}

function arg(name, fallback) {
  const prefix = name + "=";
  const inline = process.argv.find((item) => item.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const out = arg("--out", ".ci-timings/timings.json");
const baseline = readTimings([
  "scripts/ci/timings/unit.json",
  "scripts/ci/timings/e2e.json",
]);
let merged = { ...baseline };
let source = "committed baseline";

if (process.env.GITHUB_ACTIONS && process.env.GH_TOKEN) {
  try {
    const runId = execFileSync(
      "gh",
      [
        "run",
        "list",
        "--workflow=verify.yml",
        "--branch=main",
        "--event=push",
        "--status=success",
        "--limit=1",
        "--json=databaseId",
        "--jq=.[0].databaseId",
      ],
      { encoding: "utf8", timeout: 15_000 },
    ).trim();

    if (runId) {
      const dir = arg("--download-dir", ".ci-timings/download");
      mkdirSync(dir, { recursive: true });
      try {
        execFileSync(
          "gh",
          [
            "run",
            "download",
            runId,
            "--pattern",
            "test-timings-*",
            "--dir",
            dir,
          ],
          { encoding: "utf8", timeout: 30_000, stdio: "ignore" },
        );
      } catch {
        // No timings artifact on that run yet; the baseline is still valid.
      }

      const paths = walk(dir);
      if (paths.length) {
        merged = { ...merged, ...readTimings(paths) };
        source = `main run ${runId} (${paths.length} artifact files)`;
      }
    }
  } catch (error) {
    console.log(
      `[timings] main artifacts unavailable (${error instanceof Error ? error.message.split("\n")[0] : "error"}); using baseline`,
    );
  }
}

writeTimings(out, merged);
const unitCount = Object.keys(merged).filter((file) =>
  file.startsWith("tests/unit/"),
).length;
const e2eCount = Object.keys(merged).filter((file) =>
  file.startsWith("tests/e2e/"),
).length;
console.log(
  `[timings] ${unitCount} unit / ${e2eCount} e2e files from ${source}`,
);
