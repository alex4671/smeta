#!/usr/bin/env node
/**
 * Commit verification gate.
 *
 * Usage:
 *   node scripts/verification.mjs stamp          # after a passing verify run
 *   node scripts/verification.mjs stamp-valid    # from .githooks/pre-commit
 *   node scripts/verification.mjs fast-valid     # from .githooks/pre-commit
 *   node scripts/verification.mjs gate <msgfile> # from .githooks/commit-msg
 *   node scripts/verification.mjs status         # what would happen right now
 *
 * Modes live in .verify-gate.json: off | observe | enforce.
 * A stamp only counts if the working tree still matches what was verified.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fingerprint } from "./verify-fingerprint.mjs";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();

const CONFIG_PATH = join(root, ".verify-gate.json");
const STAMP_DIR = join(root, ".verify");
const STAMP_PATH = join(STAMP_DIR, "last-run.json");
const FAST_STAMP_PATH = join(STAMP_DIR, "fast.json");
const BLOCK_PATH = join(STAMP_DIR, "blocks.json");
const CHECKS = ["typecheck", "lint", "format", "unit", "build", "e2e"];

function git(args, options = {}) {
  return execFileSync("git", args, {
    cwd: root,
    maxBuffer: 50 * 1024 * 1024,
    ...options,
  });
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

function mode() {
  return (
    process.env.VERIFY_GATE_MODE || readJson(CONFIG_PATH, {}).mode || "off"
  );
}

function stampState() {
  const stamp = readJson(STAMP_PATH, null);
  if (!stamp)
    return { valid: false, reason: "no verification stamp in this worktree" };
  if (stamp.fingerprint !== fingerprint(root)) {
    return {
      valid: false,
      reason: "the working tree changed since it was verified",
    };
  }
  return { valid: true, stamp };
}

function writeStamp() {
  mkdirSync(STAMP_DIR, { recursive: true });
  writeFileSync(
    STAMP_PATH,
    JSON.stringify(
      {
        verifiedAt: new Date().toISOString(),
        head: git(["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
        fingerprint: fingerprint(root),
        checks: CHECKS,
      },
      null,
      2,
    ) + "\n",
  );
  console.log("Verification stamp written to .verify/last-run.json");
}

function stripTrailer(message) {
  return message
    .replace(/^Verified: .*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

function appendTrailer(message, trailer) {
  return `${stripTrailer(message)}\n\n${trailer}\n`;
}

function gate(messagePath) {
  const currentMode = mode();
  if (currentMode === "off") return;

  const message = readFileSync(messagePath, "utf8");
  const skip = message.match(/^Verification-Skip:\s*(.+)$/m);
  const state = stampState();

  if (state.valid) {
    writeFileSync(BLOCK_PATH, JSON.stringify({ count: 0 }));
    writeFileSync(
      messagePath,
      appendTrailer(message, `Verified: ${state.stamp.checks.join(", ")}`),
    );
    return;
  }

  if (skip) {
    writeFileSync(
      messagePath,
      appendTrailer(message, `Verified: none (skipped: ${skip[1].trim()})`),
    );
    return;
  }

  if (currentMode === "observe") {
    console.error(
      `[verify-gate] observe: would block this commit — ${state.reason}`,
    );
    writeFileSync(messagePath, appendTrailer(message, "Verified: none"));
    return;
  }

  const blocks = readJson(BLOCK_PATH, { count: 0 }).count;
  if (blocks >= 2) {
    console.error(
      "[verify-gate] enforce: already blocked twice this session, allowing the commit through",
    );
    writeFileSync(BLOCK_PATH, JSON.stringify({ count: 0 }));
    writeFileSync(
      messagePath,
      appendTrailer(message, "Verified: none (gate: gave up after 2 blocks)"),
    );
    return;
  }

  mkdirSync(STAMP_DIR, { recursive: true });
  writeFileSync(BLOCK_PATH, JSON.stringify({ count: blocks + 1 }));
  console.error(
    [
      "[verify-gate] commit blocked.",
      `  Reason: ${state.reason}.`,
      "  Run:    bun run verify",
      "  Or add a line to the commit message: Verification-Skip: <why>",
    ].join("\n"),
  );
  process.exit(1);
}

function status() {
  const state = stampState();
  console.log(`mode:   ${mode()}`);
  console.log(
    state.valid
      ? `stamp:  valid — working tree matches the last verify run`
      : `stamp:  unusable — ${state.reason}`,
  );
}

/**
 * Exit 0 when the full-verify stamp still matches this tree. The pre-commit
 * hook uses this to skip `verify:fast`: the full run is a superset, so
 * re-running the fast gate on the same bytes buys nothing.
 */
function stampValid() {
  const state = stampState();
  console.log(
    state.valid
      ? `stamp valid — verified ${state.stamp.verifiedAt}`
      : `stamp unusable — ${state.reason}`,
  );
  process.exit(state.valid ? 0 : 1);
}

/**
 * Exit 0 when `bun run verify:fast` already passed on this exact tree. This is
 * not the full gate: it only lets the pre-commit hook skip repeating the fast
 * checks the agent just ran. The commit trailer still says `Verified: none`
 * until a full `bun run verify` covers the tree.
 */
function fastStampValid() {
  const stamp = readJson(FAST_STAMP_PATH, null);
  if (!stamp) {
    console.log(
      "fast stamp unusable — no fast verification stamp in this worktree",
    );
    process.exit(1);
  }
  if (stamp.fingerprint !== fingerprint(root)) {
    console.log(
      "fast stamp unusable — the working tree changed since verify:fast",
    );
    process.exit(1);
  }
  console.log(`fast stamp valid — verified ${stamp.verifiedAt}`);
  process.exit(0);
}

const [command, argument] = process.argv.slice(2);

if (command === "stamp") writeStamp();
else if (command === "stamp-valid") stampValid();
else if (command === "fast-valid") fastStampValid();
else if (command === "gate" && argument) gate(argument);
else if (command === "gate") {
  console.error("usage: node scripts/verification.mjs gate <commit-msg-file>");
  process.exit(2);
} else status();
