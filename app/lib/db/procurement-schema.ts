import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { estimate, estimateItem } from "./estimates-schema";
import { user } from "./schema";

/**
 * Procurement tables: the owner-facing shopping list built from an estimate's
 * material lines.
 *
 * A row here is state, not a second copy of the estimate. The quantity, name,
 * unit and cost always come from the live material line; this table only
 * remembers what the owner decided about it — status, a manual quantity
 * override, the chosen supplier and a note. That is why a change to the work
 * quantity never loses a mark, and why deleting the line does not delete the
 * decision: the foreign key clears and the snapshot keeps the row readable.
 *
 * Offers are manual supplier prices for one row. There is no shop integration:
 * the owner types each price, and the page says so.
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

export const estimateProcurementItem = sqliteTable(
  "estimate_procurement_item",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /**
     * The live material line. Null after the line is deleted, which keeps the
     * decision and its offers readable instead of cascading them away.
     */
    itemId: text("item_id").references(() => estimateItem.id, {
      onDelete: "set null",
    }),
    /** needed | ordered | purchased | not_needed. */
    status: text("status").default("needed").notNull(),
    /**
     * A manual quantity in thousandths. Null means "follow the estimate",
     * so a changed work quantity updates the list without erasing a choice.
     */
    quantityMilli: integer("quantity_milli"),
    /** The supplier the owner chose for this row, overriding the catalogue. */
    supplier: text("supplier"),
    note: text("note").default("").notNull(),
    /** The last known line values, used when the line itself is gone. */
    snapshotName: text("snapshot_name").notNull(),
    snapshotUnit: text("snapshot_unit").notNull(),
    snapshotCategory: text("snapshot_category").default("").notNull(),
    snapshotSupplier: text("snapshot_supplier"),
    snapshotQuantityMilli: integer("snapshot_quantity_milli")
      .default(0)
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("estimate_procurement_item_estimate_item_unique")
      .on(table.estimateId, table.itemId)
      .where(sql`${table.itemId} is not null`),
    index("estimate_procurement_item_estimate_idx").on(table.estimateId),
    index("estimate_procurement_item_userId_idx").on(table.userId),
    index("estimate_procurement_item_itemId_idx").on(table.itemId),
  ],
);

/**
 * One manually entered supplier price for a procurement row. The comparison
 * is explicitly manual: nothing in this table is fetched from a shop.
 */
export const estimateProcurementOffer = sqliteTable(
  "estimate_procurement_offer",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    procurementItemId: text("procurement_item_id")
      .notNull()
      .references(() => estimateProcurementItem.id, { onDelete: "cascade" }),
    supplier: text("supplier").notNull(),
    /** Integer kopeck per unit, as the owner typed it. */
    priceMinor: integer("price_minor").notNull(),
    note: text("note").default("").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("estimate_procurement_offer_item_idx").on(
      table.procurementItemId,
      table.priceMinor,
    ),
    index("estimate_procurement_offer_estimate_idx").on(table.estimateId),
    index("estimate_procurement_offer_userId_idx").on(table.userId),
  ],
);
