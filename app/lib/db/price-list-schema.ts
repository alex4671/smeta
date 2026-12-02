import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * Price list tables: one catalogue of works and materials per contractor.
 *
 * A price item is a template, not a live reference: an estimate line copies
 * its name, unit and price when it is inserted, and keeps only a nullable
 * link for "where used". Editing a price later therefore never rewrites an
 * estimate that was already sent.
 *
 * Money is integer kopeck, like the estimate domain. The normalized name is
 * the deduplication key together with the kind and the unit, so an import
 * cannot silently create the same position twice.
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

export const priceItem = sqliteTable(
  "price_item",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** work | material. Free text so a future kind cannot break the reader. */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    /** Trimmed, collapsed and lowercased name used by the unique index. */
    normalizedName: text("normalized_name").notNull(),
    /** Free text: "м²", "шт.", "компл." — the same rules as an estimate line. */
    unit: text("unit").notNull(),
    /** Integer kopeck: the price shown to the customer. */
    priceMinor: integer("price_minor").default(0).notNull(),
    /** Integer kopeck: the contractor's own cost, never shown to the client. */
    costMinor: integer("cost_minor").default(0).notNull(),
    /** Free text, grouped in the UI; an empty string means "no category". */
    category: text("category").default("").notNull(),
    /** Article number from a supplier's catalogue. */
    sku: text("sku"),
    supplier: text("supplier"),
    favorite: integer("favorite", { mode: "boolean" }).default(false).notNull(),
    /** Archived positions stay readable in old estimates but leave the picker. */
    archivedAt: timestamp("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("price_item_owner_kind_name_unit_unique").on(
      table.userId,
      table.kind,
      table.normalizedName,
      table.unit,
    ),
    index("price_item_userId_archivedAt_idx").on(
      table.userId,
      table.archivedAt,
    ),
    index("price_item_userId_category_idx").on(table.userId, table.category),
  ],
);

/**
 * A material a work consumes, with the norm per unit of the work and the
 * waste percentage. The link is a template for inserting an estimate line:
 * the line copies the norm, waste and prices, so editing this row later does
 * not rewrite an estimate that was already sent.
 *
 * `costMinor` and `supplier` are optional overrides: when they are null the
 * material position's own values apply.
 */
export const workMaterial = sqliteTable(
  "work_material",
  {
    id: text("id").primaryKey(),
    workPriceItemId: text("work_price_item_id")
      .notNull()
      .references(() => priceItem.id, { onDelete: "cascade" }),
    materialPriceItemId: text("material_price_item_id")
      .notNull()
      .references(() => priceItem.id, { onDelete: "cascade" }),
    /** Integer thousandths per one unit of the work: 1.05 is 1050. */
    normQuantityMilli: integer("norm_quantity_milli").default(1_000).notNull(),
    /** Integer basis points: 10% waste is 1000. */
    wasteBasisPoints: integer("waste_basis_points").default(0).notNull(),
    /** Purchase price override; null follows the material position. */
    costMinor: integer("cost_minor"),
    /** Supplier override; null follows the material position. */
    supplier: text("supplier"),
    position: integer("position").default(0).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("work_material_pair_unique").on(
      table.workPriceItemId,
      table.materialPriceItemId,
    ),
    index("work_material_workId_idx").on(table.workPriceItemId, table.position),
  ],
);
