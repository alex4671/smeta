import { defineConfig, devices } from "@playwright/test";

// A shared machine can already have the default port occupied by another
// worktree's test server; the override keeps a run isolated without changing
// the suite.
const PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  fullyParallel: true,
  // Retries hide flakes; keep them off locally so a flake is visible.
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // Migrate first (a fresh CI checkout has no data/app.db), then build so the
    // test runs against production SSR, matching the Dockerfile's start command.
    command: "node scripts/migrate.mjs && npm run build && npm run start",
    env: {
      PORT: String(PORT),
      // E2E seeds past-due subscriptions; never let the scheduler charge them.
      BILLING_RENEWALS_ENABLED: "false",
    },
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
