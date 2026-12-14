import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Create an isolated worktree for a parallel implementer.
 *
 * A fresh worktree has no node_modules and no .env, which is what makes
 * `git worktree` awkward on this project. Link the installed modules and copy
 * the local env instead of running a second bun install.
 */
const name = process.argv[2];

if (!name || !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
  console.error("usage: bun run worktree:add -- <lowercase-name>");
  process.exit(2);
}

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const branch = `feat/${name}`;
const parent = join(tmpdir(), "opencode", "smeta-worktrees");
const directory = join(parent, name);

mkdirSync(parent, { recursive: true });

execFileSync("git", ["worktree", "add", "-b", branch, directory, "HEAD"], {
  cwd: root,
  stdio: "inherit",
});

const modules = join(root, "node_modules");
if (existsSync(modules)) {
  try {
    symlinkSync(modules, join(directory, "node_modules"), "junction");
  } catch (error) {
    console.warn(
      `Could not link node_modules (${String(error)}). Run bun install --frozen-lockfile in the worktree.`,
    );
  }
}

const env = join(root, ".env");
if (existsSync(env)) {
  copyFileSync(env, join(directory, ".env"));
}

const port = 3110 + (name.length % 80);

console.log(
  [
    "",
    `Worktree: ${directory}`,
    `Branch:   ${branch}`,
    "",
    "Use absolute paths for every file tool:",
    `  cd "${directory}"`,
    `  bun run typecheck`,
    `  E2E_PORT=${port} bun run test:e2e -- tests/e2e/<file>.spec.ts`,
    "",
    "E2E uses its own data/e2e.db in this worktree, reset on every run.",
    "When the ticket is done, commit there and merge into the integration branch",
    "from the integration worktree: git merge --ff-only " + branch,
  ].join("\n"),
);
