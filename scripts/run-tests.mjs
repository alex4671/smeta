#!/usr/bin/env bun
/**
 * Run the unit suite with Bun's worker pool.
 *
 * Files get a fresh module graph (--isolate=modules) instead of one process
 * per file; scripts/test-setup.ts resets process state after every file. The
 * worker count matches the machine's cores unless UNIT_WORKERS is set.
 */
import { spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";

const workers = Number(
  process.env.UNIT_WORKERS ?? Math.max(1, availableParallelism()),
);

const args = [
  "test",
  "tests/unit",
  "--isolate=modules",
  "--randomize",
  `--parallel=${workers}`,
  ...process.argv.slice(2),
];

const result = spawnSync(process.execPath, args, { stdio: "inherit" });

process.exit(result.status ?? 1);
