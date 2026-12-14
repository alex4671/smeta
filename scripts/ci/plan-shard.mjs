#!/usr/bin/env bun
/**
 * Decide whether this matrix shard owns any test file before setup runs. The
 * plan is computed with the exact same selection and LPT partition as the
 * shard runner, so empty shards skip dependency install, browser install and
 * the production build entirely.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

import { discoverTestFiles } from "./discover.mjs";
import { planShards } from "./plan.mjs";

function arg(name, fallback) {
  const prefix = name + "=";
  const inline = process.argv.find((item) => item.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const kind = arg("--kind", "");
if (kind !== "unit" && kind !== "e2e") {
  console.error(`[plan] invalid --kind ${kind}`);
  process.exit(2);
}

const shardSpec = arg("--shard", "1/1");
const [shard, shards] = shardSpec.split("/").map(Number);
if (
  !Number.isInteger(shard) ||
  !Number.isInteger(shards) ||
  shard < 1 ||
  shard > shards
) {
  console.error(`[plan] invalid --shard ${shardSpec}`);
  process.exit(2);
}

const selectedPath = arg("--selected", "");
const timings = arg("--timings", "");

const allFiles = discoverTestFiles(kind);
let candidates = allFiles;
if (selectedPath && existsSync(selectedPath)) {
  const selected = JSON.parse(readFileSync(selectedPath, "utf8"));
  if (!selected.full) {
    const allowed = new Set(allFiles);
    candidates = selected.files.filter((file) => allowed.has(file)).toSorted();
  }
}

const plan = planShards({
  kind,
  files: candidates,
  timings: timings || undefined,
  shards,
});
const files = plan[shard - 1].files;
const hasFiles = files.length > 0;
console.log(
  `[${kind}] plan shard ${shard}/${shards}: ${files.length} file(s), ` +
    `${hasFiles ? "setup/build/test" : "skip setup/build/test"}`,
);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `has_files=${hasFiles}\n`);
}
