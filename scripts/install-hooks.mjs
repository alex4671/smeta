import { execFileSync } from "node:child_process";
import { chmodSync, existsSync } from "node:fs";

if (!existsSync(".git")) {
  console.error("Not a git worktree — nothing to install.");
  process.exit(1);
}

execFileSync("git", ["config", "core.hooksPath", ".githooks"], {
  stdio: "inherit",
});

// Git on POSIX only runs hooks that are executable; Windows ignores the bit.
if (process.platform !== "win32") {
  for (const hook of ["commit-msg", "pre-commit"]) {
    chmodSync(`.githooks/${hook}`, 0o755);
  }
}

console.log("Git hooks enabled: core.hooksPath=.githooks");
