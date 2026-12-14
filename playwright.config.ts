import { availableParallelism } from "node:os";

import {
  defineConfig,
  devices,
  type ReporterDescription,
} from "@playwright/test";

import {
  E2E_BASE_URL,
  E2E_DATABASE_URL,
  E2E_PORT,
  E2E_SERVER_PID_FILE,
} from "./tests/e2e/env";

// The suites seed rows with better-sqlite3 directly; they must open the same
// file the test server migrated.
process.env.DATABASE_URL = E2E_DATABASE_URL;

export default defineConfig({
  testDir: "./tests/e2e",
  // Sharded runs need their own artifact folders; a single run keeps the
  // historical paths.
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? "test-results",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  fullyParallel: true,
  // One browser + the SSR server needs about two cores; extra browsers on a
  // small runner turn correct server actions into assertion timeouts.
  workers: process.env.E2E_WORKERS
    ? Number(process.env.E2E_WORKERS)
    : Math.max(1, Math.floor(availableParallelism() / 2)),
  // The payment, portal and contract journeys do real server work; under four
  // browsers the slowest one legitimately crosses 30 s without anything hung.
  timeout: 45_000,
  // Server actions that parse a file or render a PDF can take longer than the
  // 5 s default assertion window when four browsers share the machine.
  expect: { timeout: 10_000 },
  // A retry hides a bug; keep retries off everywhere.
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: (() => {
    const reporters: ReporterDescription[] = [["list"]];
    if (process.env.PLAYWRIGHT_HTML_OUTPUT_DIR) {
      reporters.push([
        "html",
        {
          open: "never",
          outputFolder: process.env.PLAYWRIGHT_HTML_OUTPUT_DIR,
        },
      ]);
    }
    if (process.env.PLAYWRIGHT_JSON_OUTPUT_FILE) {
      reporters.push([
        "json",
        { outputFile: process.env.PLAYWRIGHT_JSON_OUTPUT_FILE },
      ]);
    }
    return reporters;
  })(),
  // Keep the trace of a failed run when the next run starts; the old behaviour
  // deleted the only evidence of an intermittent failure.
  preserveOutput: "always",
  use: {
    baseURL: E2E_BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // Reset this run's own database, migrate, build for production SSR, then
    // start through e2e-serve so teardown can stop exactly this run's process.
    command: "node scripts/e2e-prepare.mjs && node scripts/e2e-serve.mjs",
    env: {
      PORT: String(E2E_PORT),
      // The app and the migration both read DATABASE_URL; E2E_DATABASE_URL is
      // the suite-level name so concurrent worktrees can pick different files.
      DATABASE_URL: E2E_DATABASE_URL,
      E2E_DATABASE_URL,
      // Lets global teardown stop this run's server instead of any listener.
      E2E_SERVER_PID_FILE,
      // E2E seeds past-due subscriptions; never let the scheduler charge them.
      BILLING_RENEWALS_ENABLED: "false",
      // The internal analytics page is allowlisted; one fixed address lets the
      // e2e suite exercise the real loader without opening it to every user.
      ANALYTICS_OWNER_EMAILS: "analytics-owner@example.com",
      // Sharded runs build once in the parent and reuse the same build/.
      SKIP_E2E_BUILD: process.env.SKIP_E2E_BUILD ?? "",
    },
    url: E2E_BASE_URL,
    reuseExistingServer: !process.env.CI && !process.env.E2E_FORCE_NEW_SERVER,
    timeout: 120_000,
    // The app's structured state-machine log made one full run ~3 000 lines of
    // noise in the agent's context; it goes to stderr. Keep both quiet unless
    // the run is being debugged: E2E_SERVER_LOGS=1 restores the pipes.
    stdout: "ignore",
    stderr: process.env.E2E_SERVER_LOGS ? "pipe" : "ignore",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
