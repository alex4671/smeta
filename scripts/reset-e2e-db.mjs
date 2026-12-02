import { rmSync } from "node:fs";

/**
 * Start every E2E run from an empty SQLite file. The dev database is
 * `./data/app.db`; this script refuses to touch anything that is not clearly
 * an e2e file.
 */
const url = process.env.E2E_DATABASE_URL ?? "./data/e2e.db";

if (url === ":memory:") {
  console.log("E2E database is in memory; nothing to reset.");
  process.exit(0);
}

if (!url.includes("e2e")) {
  console.error(`Refusing to reset a non-e2e database: ${url}`);
  process.exit(1);
}

for (const suffix of ["", "-wal", "-shm", "-journal"]) {
  rmSync(url + suffix, { force: true });
}

console.log(`E2E database reset: ${url}`);
