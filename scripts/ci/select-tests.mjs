#!/usr/bin/env bun
/**
 * Pick the unit and E2E files a pull-request diff can reach.
 *
 * The dependency graph is built from real import edges for unit tests and from
 * route-module imports plus URL literals in specs for E2E. Inputs that can
 * change runtime, build, lint, formatting, test infrastructure or selection
 * itself rerun everything; they are listed in FULL_INPUTS below and printed on
 * every run. An untested changed source file also forces a full run instead of
 * silently selecting nothing.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { discoverTestFiles } from "./discover.mjs";

export const FULL_INPUTS = [
  ".github/workflows/**",
  ".github/actions/**",
  ".bun-version",
  "package.json",
  "bun.lock",
  "bunfig.toml",
  "tsconfig.json",
  "vite.config.ts",
  "react-router.config.ts",
  "playwright.config.ts",
  ".oxlintrc.json",
  ".oxfmtrc.json",
  ".editorconfig",
  "scripts/**",
  "drizzle/**",
  "public/**",
  "assets/**",
  "app/root.tsx",
  "tests/helpers/**",
  "tests/**/helpers.ts",
  "tests/**/*helpers.ts",
  "tests/**/*fixtures.ts",
  "tests/**/*-fixture.ts",
];

function globToRegExp(pattern) {
  const source = pattern
    .replace(/[.+^$${}()|[\]\\]/g, "\\$&")
    .replaceAll("**", "\u0000")
    .replaceAll("*", "[^/]*")
    .replaceAll("\u0000", ".*");
  return new RegExp("^" + source + "$");
}
const FULL_MATCHERS = FULL_INPUTS.map(globToRegExp);

function isFullInput(file) {
  return FULL_MATCHERS.some((matcher) => matcher.test(file));
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function changedFiles(base) {
  if (!base) return null;
  try {
    const mergeBase = git(["merge-base", base, "HEAD"]);
    const output = git(["diff", "--name-only", mergeBase, "HEAD"]);
    return output ? output.split(/\r?\n/).filter(Boolean) : [];
  } catch {
    return null;
  }
}

function listFiles(directory) {
  const result = [];
  if (!existsSync(directory)) return result;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...listFiles(full));
    else result.push(full.replaceAll("\\", "/"));
  }
  return result;
}

const SOURCE_ROOTS = ["app", "emails", "server", "tests", "scripts"];
let sourceFilesCache;
function sourceFiles() {
  sourceFilesCache ??= SOURCE_ROOTS.flatMap((root) => listFiles(root));
  return sourceFilesCache;
}

function resolveImport(specifier, fromFile) {
  let base;
  if (specifier.startsWith("~/")) base = join("app", specifier.slice(2));
  else if (specifier.startsWith("@emails/"))
    base = join("emails", specifier.slice(8));
  else if (specifier.startsWith("."))
    base = resolve(dirname(fromFile), specifier);
  else return null;

  const candidates = [
    base,
    base + ".ts",
    base + ".tsx",
    base + ".js",
    base + ".mjs",
    base + ".json",
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  for (const candidate of candidates) {
    const rel = relative(".", candidate).replaceAll("\\", "/");
    if (existsSync(candidate) && statSync(candidate).isFile()) return rel;
  }
  return null;
}

const IMPORT_RE =
  /(?:from\s*|import\s*)["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

let graphCache;
export function importGraph() {
  if (graphCache) return graphCache;
  const graph = new Map();
  for (const file of sourceFiles()) {
    if (!/\.(?:[cm]?[jt]sx?)$/.test(file)) continue;
    const source = readFileSync(file, "utf8");
    const deps = new Set();
    for (const match of source.matchAll(IMPORT_RE)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      const target = specifier ? resolveImport(specifier, file) : null;
      if (target) deps.add(target);
    }
    graph.set(file, deps);
  }
  graphCache = graph;
  return graph;
}

export function reachable(start, graph) {
  const seen = new Set();
  const stack = [start];
  while (stack.length) {
    const current = stack.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    for (const next of graph.get(current) ?? []) stack.push(next);
  }
  return seen;
}

function routePathForFile(file) {
  const name = file
    .split("/")
    .pop()
    .replace(/\.(?:tsx?|jsx?)$/, "");
  if (name === "root" || name === "routes") return null;
  const segments = [];
  for (const raw of name.split(".")) {
    if (raw === "_index") continue;
    if (raw.startsWith("_")) continue;
    const segment = raw.replace(/^_+|_+$/g, "");
    if (!segment) continue;
    segments.push(segment.startsWith("$") ? ":param" : segment);
  }
  return "/" + segments.join("/");
}

let routesCache;
export function routes() {
  if (routesCache) return routesCache;
  routesCache = listFiles("app/routes")
    .filter((file) => /\.(?:tsx?|jsx?)$/.test(file))
    .map((file) => ({ file, path: routePathForFile(file) }))
    .filter((route) => route.path !== null);
  return routesCache;
}

export function routeMatchesLiteral(routePath, literal) {
  const clean = literal.split(/[?#]/)[0].replace(/\${[^}]*}/g, ":param");
  if (!clean.startsWith("/")) return false;
  if (clean === "/") return routePath === "/";
  const regexChars = "[](){}.*+?\\";
  const pathParts = clean
    .split("/")
    .filter(Boolean)
    .map((part) =>
      part.startsWith(":") || [...part].some((ch) => regexChars.includes(ch))
        ? ":param"
        : part,
    );
  const routeParts = routePath.split("/").filter(Boolean);
  if (pathParts.length === 0 || routeParts.length === 0) return false;
  // Route modules are reachable when the spec visits that route or one of its
  // child URLs. A parent URL ("/estimates") never selects a dynamic child
  // route ("/estimates/:id") unless the spec names that child.
  if (routeParts.length > pathParts.length) return false;
  return routeParts.every(
    (part, index) => part === ":param" || part === pathParts[index],
  );
}

function urlLiterals(source) {
  const found = new Set();
  for (const match of source.matchAll(/["'`](\/[A-Za-z0-9_\-${}./:~?=&]*)/g)) {
    found.add(match[1]);
  }
  // Regex literals such as /\/estimates\/[0-9a-f-]{36}$/ describe a URL too.
  const regexLiteral = new RegExp(
    "(?:^|[=(,:;!&|?{}[\\]\\n])\\s*(\\/(?:\\\\/|[^/\\n])+/[a-z]*)",
    "g",
  );
  for (const match of source.matchAll(regexLiteral)) {
    const literal = match[1]
      .replace(/\\\//g, "/")
      .replace(/^\/|\/[a-z]*$/g, "");
    if (literal.startsWith("/") && /^\/[A-Za-z]/.test(literal)) {
      found.add(literal.replace(/\$\^?|\^/g, ""));
    }
  }
  return found;
}

export function e2eRouteDeps(file) {
  const graph = importGraph();
  const deps = reachable(file, graph);
  const literals = new Set();
  for (const dep of deps) {
    if (/\.(?:[cm]?[jt]sx?)$/.test(dep)) {
      for (const literal of urlLiterals(readFileSync(dep, "utf8"))) {
        literals.add(literal);
      }
    }
  }
  for (const route of routes()) {
    if (
      [...literals].some((literal) => routeMatchesLiteral(route.path, literal))
    ) {
      for (const dep of reachable(route.file, graph)) deps.add(dep);
    }
  }
  return deps;
}

export function selectTests({
  kind,
  changed,
  allFiles = discoverTestFiles(kind),
}) {
  if (!changed) {
    return {
      full: true,
      reasons: ["no base diff; full suite"],
      files: allFiles,
    };
  }

  const fullReasons = changed.filter(isFullInput);
  if (fullReasons.length) {
    return { full: true, reasons: fullReasons, files: allFiles };
  }

  const graph = importGraph();
  const changedSet = new Set(changed);
  const files =
    kind === "unit"
      ? allFiles.filter((file) => {
          const deps = reachable(file, graph);
          return [...changedSet].some((path) => deps.has(path));
        })
      : allFiles.filter((file) => {
          const deps = e2eRouteDeps(file);
          return [...changedSet].some((path) => deps.has(path));
        });

  // A source change no test can reach must not disappear. Run the whole suite
  // instead of silently selecting nothing.
  const sourceChanges = changed.filter((file) =>
    /^(?:app|emails|server)\//.test(file),
  );
  const uncovered = sourceChanges.filter(
    (path) =>
      !discoverTestFiles("unit").some((test) =>
        reachable(test, graph).has(path),
      ) &&
      !discoverTestFiles("e2e").some((test) => e2eRouteDeps(test).has(path)),
  );
  if (uncovered.length) {
    return {
      full: true,
      reasons: ["uncovered source change: " + uncovered.join(", ")],
      files: allFiles,
    };
  }

  const full = files.length === allFiles.length;
  return {
    full,
    reasons: full ? ["all test files reachable"] : [],
    files,
  };
}

const isMain =
  import.meta.main ??
  (process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isMain) {
  const argv = process.argv.slice(2);
  let kind = "unit";
  let base = process.env.GITHUB_BASE_SHA ?? process.env.SELECTION_BASE ?? "";
  let out = "";
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg.startsWith("--kind=")) kind = arg.slice(7);
    else if (arg === "--kind") kind = argv[++index];
    else if (arg.startsWith("--base=")) base = arg.slice(7);
    else if (arg === "--base") base = argv[++index];
    else if (arg.startsWith("--out=")) out = arg.slice(6);
    else if (arg === "--out") out = argv[++index];
  }

  const forceFull =
    process.env.GITHUB_EVENT_NAME === "push" ||
    process.env.GITHUB_EVENT_NAME === "merge_group" ||
    process.env.GITHUB_EVENT_NAME === "workflow_dispatch" ||
    process.env.FULL_SUITE === "1";

  const changed = forceFull ? null : changedFiles(base);
  const allFiles = discoverTestFiles(kind);
  const result = selectTests({ kind, changed, allFiles });

  console.log(
    `[select] ${kind}: ${result.full ? "FULL" : `${result.files.length} of ${allFiles.length} files`}` +
      (result.reasons.length ? ` (${result.reasons.join("; ")})` : ""),
  );
  if (result.full) {
    console.log("[select] full-suite inputs:");
    for (const pattern of FULL_INPUTS) console.log("  " + pattern);
  }
  if (out) {
    writeFileSync(out, JSON.stringify({ kind, ...result }, null, 2) + "\n");
  } else {
    console.log(result.files.join("\n"));
  }
  if (process.env.GITHUB_OUTPUT) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `has_files=${result.files.length > 0}\nselected_count=${result.files.length}\nfull=${result.full}\n`,
    );
  }
}
