import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * Estimate tables. Like the billing schema, they live beside the auth-owned
 * schema.ts because the auth generator rewrites that file wholesale.
 *
 * Totals are never stored: a line is quantity (thousandths) times unit price
 * (kopeck), and the route computes it from the rows with the pure totals
 * module. Timestamps are epoch milliseconds, matching the rest of the database.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .$onUpdate(() => new Date())
    .notNull();

export const estimate = sqliteTable(
  "estimate",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("estimate_userId_createdAt_idx").on(table.userId, table.createdAt),
  ],
);

export const estimateSection = sqliteTable(
  "estimate_section",
  {
    id: text("id").primaryKey(),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    position: integer("position").default(0).notNull(),
  },
  (table) => [
    index("estimate_section_estimateId_idx").on(
      table.estimateId,
      table.position,
    ),
  ],
);

export const estimateItem = sqliteTable(
  "estimate_item",
  {
    id: text("id").primaryKey(),
    sectionId: text("section_id")
      .notNull()
      .references(() => estimateSection.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    unit: text("unit").notNull(),
    /** Integer thousandths: 12.5 units are stored as 12500. */
    quantityMilli: integer("quantity_milli").default(0).notNull(),
    /** Integer kopeck: 100 rubles is stored as 10000. */
    unitPriceMinor: integer("unit_price_minor").default(0).notNull(),
    position: integer("position").default(0).notNull(),
  },
  (table) => [
    index("estimate_item_sectionId_idx").on(table.sectionId, table.position),
  ],
);
