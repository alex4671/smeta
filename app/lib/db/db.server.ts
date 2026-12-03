import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import * as actsSchema from "./acts-schema";
import * as aiSchema from "./ai-schema";
import * as analyticsSchema from "./analytics-schema";
import * as authSchema from "./schema";
import * as billingSchema from "./billing-schema";
import * as brandSchema from "./brand-schema";
import * as brigadeSchema from "./brigade-schema";
import * as clientsSchema from "./clients-schema";
import * as contractsSchema from "./contracts-schema";
import * as estimateImportSchema from "./estimate-import-schema";
import * as estimatesSchema from "./estimates-schema";
import * as growthSchema from "./growth-schema";
import * as integrationsSchema from "./integrations-schema";
import * as invoicesSchema from "./invoices-schema";
import * as notificationsSchema from "./notifications-schema";
import * as onboardingSchema from "./onboarding-schema";
import * as paymentsSchema from "./payments-schema";
import * as portalSchema from "./portal-schema";
import * as procurementSchema from "./procurement-schema";
import * as priceIndexSchema from "./price-index-schema";
import * as priceListSchema from "./price-list-schema";
import * as salesSchema from "./sales-schema";
import * as teamSchema from "./team-schema";
import * as telegramSchema from "./telegram-schema";

const databaseUrl = process.env.DATABASE_URL ?? "./data/app.db";

if (databaseUrl !== ":memory:") {
  mkdirSync(dirname(databaseUrl), { recursive: true });
}

const client = new Database(databaseUrl);

client.pragma("journal_mode = WAL");
client.pragma("busy_timeout = 5000");
client.pragma("foreign_keys = ON");

/**
 * SQLite's built-in lower() folds ASCII only, so a Cyrillic search would miss
 * «Кухня» when the user types «кухня». This deterministic function uses the
 * runtime's Unicode case folding, which is what the list search needs.
 */
client.function("casefold", { deterministic: true }, (value) =>
  typeof value === "string" ? value.toLowerCase() : null,
);

/**
 * One schema object for Drizzle. The auth tables stay in their own module and
 * the billing tables in theirs, because the auth generator rewrites
 * `schema.ts` wholesale; the combined object is what queries and transactions
 * see.
 */
export const schema = {
  ...actsSchema,
  ...analyticsSchema,
  ...aiSchema,
  ...authSchema,
  ...billingSchema,
  ...brandSchema,
  ...brigadeSchema,
  ...clientsSchema,
  ...contractsSchema,
  ...estimateImportSchema,
  ...estimatesSchema,
  ...priceListSchema,
  ...priceIndexSchema,
  ...salesSchema,
  ...notificationsSchema,
  ...onboardingSchema,
  ...paymentsSchema,
  ...portalSchema,
  ...procurementSchema,
  ...growthSchema,
  ...integrationsSchema,
  ...invoicesSchema,
  ...telegramSchema,
  ...teamSchema,
};

export const db = drizzle({ client, schema });
