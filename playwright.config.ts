import { defineConfig, devices } from "@playwright/test";

import {
  E2E_BASE_URL,
  E2E_DATABASE_URL,
  E2E_PORT,
  E2E_SERVER_PID_FILE,
} from "./tests/e2e/env";

export default defineConfig({
  testDir: "./tests/e2e",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  fullyParallel: true,
  // Retries hide flakes; keep them off locally so a flake is visible.
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: E2E_BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // Migrate first (a fresh CI checkout has no e2e database), then build so the
    // test runs against production SSR. e2e-serve records its pid for teardown
    // and then imports the same server.js the Dockerfile starts.
    command:
      "node scripts/migrate.mjs && npm run build && node scripts/e2e-serve.mjs",
    env: {
      PORT: String(E2E_PORT),
      // The app and the migration both read DATABASE_URL; E2E_DATABASE_URL is
      // the suite-level name so concurrent worktrees can pick different files.
      DATABASE_URL: E2E_DATABASE_URL,
      // Lets global teardown stop this run's server instead of any listener.
      E2E_SERVER_PID_FILE,
      // E2E seeds past-due subscriptions; never let the scheduler charge them.
      BILLING_RENEWALS_ENABLED: "false",
    },
    url: E2E_BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
