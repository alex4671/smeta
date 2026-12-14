import { DEFAULT_WEIGHT_MS, readTimings } from "./timings.mjs";

/**
 * LPT (longest-processing-time first) partition. Every candidate file lands
 * in exactly one shard. The coverage assertion is not advisory: a plan that
 * drops or duplicates a file throws before a shard starts.
 */
export function planShards({ kind, files, timings, shards }) {
  if (!Number.isInteger(shards) || shards < 1) {
    throw new Error(`shard count must be a positive integer, got ${shards}`);
  }

  const timingPaths = (timings ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const weights = readTimings(timingPaths);
  const defaultWeight = DEFAULT_WEIGHT_MS[kind] ?? 1000;
  const ordered = files.toSorted((a, b) => {
    const delta = (weights[b] ?? defaultWeight) - (weights[a] ?? defaultWeight);
    return delta !== 0 ? delta : a.localeCompare(b);
  });

  const groups = Array.from({ length: shards }, (_, index) => ({
    index: index + 1,
    files: [],
    weight: 0,
  }));

  for (const file of ordered) {
    const target = groups.reduce((best, group) =>
      group.weight < best.weight ||
      (group.weight === best.weight && group.files.length < best.files.length)
        ? group
        : best,
    );
    target.files.push(file);
    target.weight += weights[file] ?? defaultWeight;
  }

  const seen = new Set();
  for (const group of groups) {
    group.files.sort();
    for (const file of group.files) {
      if (seen.has(file))
        throw new Error(`duplicate file in shard plan: ${file}`);
      seen.add(file);
    }
  }

  const expected = new Set(files);
  const missing = [...expected].filter((file) => !seen.has(file));
  const extra = [...seen].filter((file) => !expected.has(file));
  if (missing.length || extra.length) {
    throw new Error(
      `shard plan coverage mismatch: missing=${missing.join(",") || "none"} extra=${extra.join(",") || "none"}`,
    );
  }

  return groups;
}
