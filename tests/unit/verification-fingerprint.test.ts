import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fingerprint } from "../../scripts/verify-fingerprint.mjs";

let root: string;

/**
 * The pre-commit hook runs this suite from inside a `git commit`, which hands
 * its own repository variables (`GIT_DIR`, `GIT_INDEX_FILE`, ...) to the
 * process. Passing them on would point the fixture's git at the real checkout,
 * so the fixture gets a clean environment with no `GIT_*` variables at all.
 */
const GIT_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);

function git(...args: string[]) {
  return execFileSync("git", args, { cwd: root, env: GIT_ENV });
}

function commit(message: string) {
  git(
    "-c",
    "user.name=Verify Fingerprint Test",
    "-c",
    "user.email=verify@example.test",
    "commit",
    "-qm",
    message,
  );
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "verify-fingerprint-"));

  git("init", "-q");
  git("config", "core.autocrlf", "false");
  writeFileSync(join(root, "app.ts"), "export const value = 1;\n");
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs", "page.md"), "# page\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

describe("verification fingerprint", () => {
  it("changes when a code file changes", () => {
    const before = fingerprint(root);

    writeFileSync(join(root, "app.ts"), "export const value = 2;\n");

    expect(fingerprint(root)).not.toBe(before);
  });

  it("ignores a documentation edit", () => {
    const before = fingerprint(root);

    writeFileSync(join(root, "docs", "page.md"), "# page edited\n");

    expect(fingerprint(root)).toBe(before);
  });

  it("survives a commit that does not change code", () => {
    const before = fingerprint(root);

    git("add", ".");
    commit("Document the page");

    expect(fingerprint(root)).toBe(before);
  });

  it("ignores a commit-local temporary index", () => {
    writeFileSync(join(root, "old.ts"), "export const old = true;\n");
    git("add", ".");
    commit("Add two files");
    git("mv", "old.ts", "new.ts");

    const before = fingerprint(root);
    const temporaryIndex = join(root, ".git", "commit-index");

    // What `git commit -- <paths>` does: build an index from HEAD, which
    // still carries the pre-rename path and hides the staged rename.
    execFileSync("git", ["read-tree", "HEAD"], {
      cwd: root,
      env: { ...GIT_ENV, GIT_INDEX_FILE: temporaryIndex },
    });

    process.env.GIT_INDEX_FILE = temporaryIndex;

    try {
      expect(fingerprint(root)).toBe(before);
    } finally {
      delete process.env.GIT_INDEX_FILE;
    }
  });

  it("changes when a tracked code file is deleted", () => {
    git("add", "app.ts");
    commit("Add code");

    const before = fingerprint(root);

    unlinkSync(join(root, "app.ts"));

    expect(fingerprint(root)).not.toBe(before);
  });
});
