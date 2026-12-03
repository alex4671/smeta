import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { defineConfig } from "drizzle-kit";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

const url = process.env.DATABASE_URL ?? "./data/app.db";

// drizzle-kit opens the file directly and will not create the parent
// directory, so a fresh clone fails on the gitignored ./data folder.
if (url !== ":memory:") {
  mkdirSync(dirname(url), { recursive: true });
}

export default defineConfig({
  schema: [
    "./app/lib/db/schema.ts",
    "./app/lib/db/schedule-schema.ts",
    "./app/lib/db/acts-schema.ts",
    "./app/lib/db/analytics-schema.ts",
    "./app/lib/db/ai-schema.ts",
    "./app/lib/db/audit-schema.ts",
    "./app/lib/db/billing-schema.ts",
    "./app/lib/db/brand-schema.ts",
    "./app/lib/db/brigade-schema.ts",
    "./app/lib/db/clients-schema.ts",
    "./app/lib/db/contracts-schema.ts",
    "./app/lib/db/estimates-schema.ts",
    "./app/lib/db/estimate-import-schema.ts",
    "./app/lib/db/floor-plan-schema.ts",
    "./app/lib/db/integrations-schema.ts",
    "./app/lib/db/price-list-schema.ts",
    "./app/lib/db/price-index-schema.ts",
    "./app/lib/db/sales-schema.ts",
    "./app/lib/db/notifications-schema.ts",
    "./app/lib/db/onboarding-schema.ts",
    "./app/lib/db/payments-schema.ts",
    "./app/lib/db/portal-schema.ts",
    "./app/lib/db/procurement-schema.ts",
    "./app/lib/db/telegram-schema.ts",
    "./app/lib/db/growth-schema.ts",
    "./app/lib/db/invoices-schema.ts",
    "./app/lib/db/team-schema.ts",
  ],
  out: "./drizzle",
  dialect: "sqlite",
  dbCredentials: {
    url,
  },
  strict: true,
  verbose: true,
});
