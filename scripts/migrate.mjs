import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

// Mirrors the defaults in app/lib/db/db.server.ts and drizzle.config.ts so the
// container can migrate the SQLite file before the server starts.
const databaseUrl = process.env.DATABASE_URL ?? "./data/app.db";

if (databaseUrl !== ":memory:") {
  mkdirSync(dirname(databaseUrl), { recursive: true });
}

const client = new Database(databaseUrl);

try {
  migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  console.log(`Migrations applied to ${databaseUrl}`);
} finally {
  client.close();
}
