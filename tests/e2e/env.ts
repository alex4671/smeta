import { join } from "node:path";

/**
 * Several git worktrees can run Playwright at the same time, so the port and
 * the SQLite file are configurable. Without env the defaults keep
 * `npm run test:e2e` behaving exactly as before.
 */
const DEFAULT_PORT = 3100;
// The reset script refuses any path without "e2e" in it, so the default must
// itself be an e2e file. DATABASE_URL is still honoured for worktrees, but a
// stray ./data/app.db must never become the test database.
const DEFAULT_DATABASE_URL = "./data/e2e.db";

function readPort(): number {
  const raw = process.env.E2E_PORT ?? String(DEFAULT_PORT);
  const port = Number(raw);

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`E2E_PORT must be a TCP port, got "${raw}"`);
  }

  return port;
}

export const E2E_PORT = readPort();
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

/**
 * `E2E_DATABASE_URL` is the suite-level knob: playwright.config.ts passes it to
 * the migration and the server as `DATABASE_URL`, and the raw-SQL seeds read it
 * here. `DATABASE_URL` is still honoured for a run that sets only that.
 */
const configuredDatabaseUrl =
  process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL;

export const E2E_DATABASE_URL =
  configuredDatabaseUrl?.includes("e2e") === true
    ? configuredDatabaseUrl
    : DEFAULT_DATABASE_URL;

/**
 * The server writes its pid here before listening. The global teardown stops
 * only that process, and the path is inside the checkout, so two worktrees
 * never share a record and never kill each other's server.
 */
export const E2E_SERVER_PID_FILE = join(
  "node_modules",
  ".cache",
  "smeta-e2e",
  `server-${E2E_PORT}.pid`,
);
