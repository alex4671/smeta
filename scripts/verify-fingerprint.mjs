import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Documentation cannot change a check result. Keeping it out of the fingerprint
 * means a wiki edit after a green run does not force the whole gate to run
 * again; code, tests and config are still hashed.
 */
const DOCUMENTATION_ONLY = /^(?:docs\/|\.scratch\/)|(?:^|\/)\.md$/i;

/**
 * The commit hooks run inside a `git commit`, which passes a temporary index
 * (`GIT_INDEX_FILE`) and other view overrides. A pathspec commit builds that
 * index from HEAD, hiding staged paths such as a rename, so `git ls-files`
 * must see the checkout's real index instead. Drop every inherited `GIT_*`
 * variable: the fingerprint describes the tree, not the commit in progress.
 */
function gitEnv() {
  const env = { ...process.env };

  for (const name of Object.keys(env)) {
    if (name.startsWith("GIT_")) delete env[name];
  }

  return env;
}

/**
 * One fingerprint for the tree a verification run covered: the contents of
 * every tracked and untracked file that can affect a check.
 *
 * It hashes file contents rather than `git rev-parse HEAD`, so committing the
 * verified tree does not invalidate the stamp, and a docs-only commit keeps it.
 * A tracked file deleted from the working tree hashes as a sentinel, so the
 * deletion still invalidates.
 *
 * Shared by the full-verify stamp and the fast stamp so the two cannot drift.
 */
export function fingerprint(root) {
  const env = gitEnv();
  const git = (args) =>
    execFileSync("git", args, { cwd: root, env, maxBuffer: 50 * 1024 * 1024 });

  const files = new Set([
    ...git(["ls-files", "-z"]).toString("utf8").split("\0"),
    ...git(["ls-files", "--others", "--exclude-standard", "-z"])
      .toString("utf8")
      .split("\0"),
  ]);

  const hash = createHash("sha256");

  for (const file of [...files]
    .filter((entry) => entry && !DOCUMENTATION_ONLY.test(entry))
    .toSorted()) {
    hash.update(file);
    hash.update(String.fromCharCode(0));

    const full = join(root, file);

    if (existsSync(full)) {
      hash.update(readFileSync(full));
    } else {
      hash.update(String.fromCharCode(0) + "deleted");
    }

    hash.update(String.fromCharCode(0));
  }

  return hash.digest("hex");
}
