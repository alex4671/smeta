import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * One fingerprint for the tree a verification run covered: HEAD plus every
 * changed or untracked file. `git add` does not invalidate it, because staging
 * changes the index, not the contents; any later edit does.
 *
 * Shared by the full-verify stamp and the fast stamp so the two cannot drift.
 */
export function fingerprint(root) {
  const git = (args) =>
    execFileSync("git", args, { cwd: root, maxBuffer: 50 * 1024 * 1024 });

  const hash = createHash("sha256");
  hash.update(git(["rev-parse", "HEAD"]));

  const changed = new Set([
    ...git(["diff", "--name-only", "-z", "HEAD"])
      .toString("utf8")
      .split(String.fromCharCode(0))
      .filter(Boolean),
    ...git(["ls-files", "--others", "--exclude-standard", "-z"])
      .toString("utf8")
      .split(String.fromCharCode(0))
      .filter(Boolean),
  ]);

  for (const file of [...changed].toSorted()) {
    hash.update(file);
    const full = join(root, file);
    hash.update(
      existsSync(full)
        ? readFileSync(full)
        : String.fromCharCode(0) + "deleted",
    );
  }

  return hash.digest("hex");
}
