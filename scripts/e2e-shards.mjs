#!/usr/bin/env node
/**
 * Run the Playwright suite as N isolated shards. Each shard has its own port,
 * SQLite file and artifact folder, so the machines' cores are used without the
 * single-server contention that made extra workers flaky.
 *
 * State is also scoped by the base port: the database, traces and reports carry
 * `E2E_PORT`, so two gates on the same checkout (or a leftover server from a
 * previous run) never reset, lock or overwrite each other's files.
 *
 * Sharding is by spec file, not by test: tests inside one file keep their
 * order and database. Files are distributed greedily by test count.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DEFAULT_SHARDS = process.env.CI ? 2 : 3;
const requestedShards = Number(process.env.E2E_SHARDS ?? DEFAULT_SHARDS);

if (!Number.isInteger(requestedShards) || requestedShards < 1) {
  console.error(
    `[e2e] E2E_SHARDS must be a positive integer, got "${process.env.E2E_SHARDS}"`,
  );
  process.exit(1);
}

const shards = Math.min(8, requestedShards);
const basePort = Number(process.env.E2E_PORT ?? 3100);
const playwrightCli = join(
  process.cwd(),
  "node_modules",
  "@playwright",
  "test",
  "cli.js",
);

if (!Number.isInteger(basePort) || basePort < 1 || basePort > 65_535) {
  console.error(
    `[e2e] E2E_PORT must be a TCP port, got "${process.env.E2E_PORT}"`,
  );
  process.exit(1);
}

const files = readdirSync("tests/e2e")
  .filter((file) => file.endsWith(".spec.ts"))
  .map((file) => "tests/e2e/" + file)
  .toSorted();

function testCount(file) {
  const source = readFileSync(file, "utf8");

  return Math.max(1, (source.match(/^\s*test\(/gm) ?? []).length);
}

const groups = Array.from({ length: shards }, () => ({ files: [], tests: 0 }));

for (const file of files.toSorted((a, b) => testCount(b) - testCount(a))) {
  const lightest = groups.reduce((a, b) => (a.tests <= b.tests ? a : b));

  lightest.files.push(file);
  lightest.tests += testCount(file);
}

function prefixOutput(child, shard) {
  const prefix = `[e2e ${shard}] `;
  let buffered = "";

  const write = (chunk) => {
    buffered += chunk;

    const lines = buffered.split(/\r?\n/);

    buffered = lines.pop() ?? "";

    for (const line of lines) process.stdout.write(prefix + line + "\n");
  };

  child.stdout.on("data", (chunk) => write(String(chunk)));
  child.stderr.on("data", (chunk) => write(String(chunk)));
  child.on("close", () => {
    if (buffered) process.stdout.write(prefix + buffered + "\n");
  });
}

if (process.env.SKIP_E2E_BUILD !== "1") {
  console.log("[e2e] building once for every shard...");

  const code = await new Promise((resolve) => {
    const child = spawn(
      process.platform === "win32" ? "cmd.exe" : "npm",
      process.platform === "win32"
        ? ["/d", "/s", "/c", "npm run build"]
        : ["run", "build"],
      { stdio: "inherit" },
    );

    child.on("error", (error) => {
      console.error(`[e2e] build failed: ${error.message}`);
      resolve(1);
    });
    child.on("close", (exitCode) => resolve(exitCode ?? 1));
  });

  if (code !== 0) process.exit(code);
}

const started = Date.now();
const running = groups.map((group, index) => {
  const shard = index + 1;
  const port = basePort + index;

  console.log(
    `[e2e] shard ${shard}/${shards}: ${group.files.length} files, ` +
      `${group.tests} tests, port ${port}`,
  );

  const child = spawn(
    process.execPath,
    [playwrightCli, "test", ...group.files],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        E2E_PORT: String(port),
        E2E_DATABASE_URL: `./data/e2e-${port}-shard-${shard}.db`,
        SKIP_E2E_BUILD: "1",
        E2E_FORCE_NEW_SERVER: "1",
        PLAYWRIGHT_OUTPUT_DIR: join(
          "test-results",
          `port-${basePort}`,
          `shard-${shard}`,
        ),
        PLAYWRIGHT_HTML_OUTPUT_DIR: join(
          "playwright-report",
          `port-${basePort}`,
          `shard-${shard}`,
        ),
      },
    },
  );

  prefixOutput(child, shard);

  return new Promise((resolve) =>
    child.on("close", (code) => resolve(code ?? 1)),
  );
});

const codes = await Promise.all(running);
const failed = codes.filter((code) => code !== 0).length;
const seconds = ((Date.now() - started) / 1000).toFixed(1);

if (failed > 0) {
  console.error(`[e2e] ${failed} of ${shards} shard(s) failed in ${seconds}s`);
  process.exit(1);
}

console.log(`[e2e] ${shards} shard(s) passed in ${seconds}s`);
