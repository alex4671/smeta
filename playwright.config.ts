import { defineConfig, devices } from "@playwright/test";

// Parallel worktrees must not fight over one port or one database file. Each
// worktree gets its own port via E2E_PORT and its own SQLite file; the reset
// script starts every run from a clean e2e database, never the dev one.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? "./data/e2e.db";
const baseURL = `http://127.0.0.1:${PORT}`;

// The suites seed rows with better-sqlite3 directly; they must open the same
// file the test server migrated.
process.env.DATABASE_URL = E2E_DATABASE_URL;

export default defineConfig({
  testDir: "./tests/e2e",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  fullyParallel: true,
  // Retries hide flakes; keep them off locally so a flake is visible.
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  // Keep the trace of a failed run when the next run starts; the old behaviour
  // deleted the only evidence of an intermittent failure.
  preserveOutput: "always",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // Migrate first (a fresh CI checkout has no data/app.db), then build so the
    // test runs against production SSR, matching the Dockerfile's start command.
    command:
      "node scripts/reset-e2e-db.mjs && node scripts/migrate.mjs && npm run build && npm run start",
    env: {
      PORT: String(PORT),
      DATABASE_URL: E2E_DATABASE_URL,
      E2E_DATABASE_URL,
      // E2E seeds past-due subscriptions; never let the scheduler charge them.
      BILLING_RENEWALS_ENABLED: "false",
    },
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // The app's structured state-machine log made one full run ~3 000 lines of
    // noise in the agent's context; it goes to stderr. Keep both quiet unless
    // the run is being debugged: E2E_SERVER_LOGS=1 restores the pipes.
    stdout: "ignore",
    stderr: process.env.E2E_SERVER_LOGS ? "pipe" : "ignore",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
