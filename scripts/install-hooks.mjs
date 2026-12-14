#!/usr/bin/env bun
/**
 * Install the pinned hk binary and register its hooks.
 *
 * hk owns pre-commit (format + lint staged files) and pre-push (the local fast
 * gate), so the hook runs even when an agent skips the documented commands.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HK_VERSION = "2.16.0";

if (process.env.CI) {
  console.log("[hooks] CI detected; skipping local hk hook install");
  process.exit(0);
}

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
process.chdir(root);

const platform =
  process.platform === "win32"
    ? "pc-windows-msvc"
    : process.platform === "darwin"
      ? "apple-darwin"
      : "unknown-linux-gnu";
const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
const ext = process.platform === "win32" ? ".zip" : ".tar.gz";
const asset = `hk-${arch}-${platform}${ext}`;
const url = `https://github.com/jdx/hk/releases/download/v${HK_VERSION}/${asset}`;

const binDir = join(root, "node_modules", ".bin");
const binName = process.platform === "win32" ? "hk.exe" : "hk";
const binPath = join(binDir, binName);

function hasPinnedHk() {
  if (!existsSync(binPath)) return false;
  const result = spawnSync(binPath, ["--version"], { encoding: "utf8" });
  return result.status === 0 && result.stdout.includes(HK_VERSION);
}

if (!hasPinnedHk()) {
  mkdirSync(binDir, { recursive: true });
  const temp = mkdtempSync(join(tmpdir(), "hk-install-"));
  try {
    const archive = join(temp, asset);
    execFileSync("curl", ["-fsSL", url, "-o", archive], { stdio: "inherit" });
    execFileSync("tar", ["-xf", archive, "-C", temp], { stdio: "inherit" });
    const extracted = join(temp, binName);
    if (!existsSync(extracted)) {
      throw new Error(`hk archive did not contain ${binName}`);
    }
    copyFileSync(extracted, binPath);
    if (process.platform !== "win32") chmodSync(binPath, 0o755);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  execFileSync("git", ["config", "--unset", "core.hooksPath"], {
    stdio: "ignore",
  });
} catch {
  // Already unset.
}

const install = spawnSync(
  binPath,
  ["install", "--legacy", "--force", "--cd", root],
  { stdio: "inherit" },
);
if (install.status !== 0) process.exit(install.status ?? 1);
console.log(`[hooks] hk ${HK_VERSION} hooks installed`);
