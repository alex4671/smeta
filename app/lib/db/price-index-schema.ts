import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * The regional price index: aggregates only, rebuilt from anonymised price
 * observations. No raw price, owner, client, estimate or cost is stored here.
 *
 * A row is one region + category + unit cell. The sample count and the owner
 * count are kept so the publishing rule can be applied at read time; the
 * figures themselves are medians and nearest-rank percentiles in kopeck.
 * Label columns keep the contractors' spelling for display while the slug and
 * unit key drive grouping and the public URL.
 */
const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

export const priceIndexAggregate = sqliteTable(
  "price_index_aggregate",
  {
    id: text("id").primaryKey(),
    /** Federal-subject code from regions.ts, e.g. "moskva". */
    region: text("region").notNull(),
    categorySlug: text("category_slug").notNull(),
    categoryLabel: text("category_label").notNull(),
    /** The spelling shown on the page, e.g. "м²". */
    unit: text("unit").notNull(),
    /** Case- and superscript-insensitive grouping key, e.g. "м2". */
    unitKey: text("unit_key").notNull(),
    sampleCount: integer("sample_count").notNull(),
    /** Distinct contractors, used by the k-anonymity rule. */
    ownerCount: integer("owner_count").notNull(),
    medianMinor: integer("median_minor").notNull(),
    p25Minor: integer("p25_minor").notNull(),
    p75Minor: integer("p75_minor").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("price_index_aggregate_cell_unique").on(
      table.region,
      table.categorySlug,
      table.unitKey,
    ),
    index("price_index_aggregate_region_category_idx").on(
      table.region,
      table.categorySlug,
    ),
    index("price_index_aggregate_category_idx").on(table.categorySlug),
  ],
);

/**
 * The rebuild heartbeat. One row, written by every successful rebuild, so a
 * public request can tell whether the aggregate is stale and the health probe
 * can report the last completed pass.
 */
export const priceIndexState = sqliteTable("price_index_state", {
  id: text("id").primaryKey(),
  lastRebuiltAt: timestamp("last_rebuilt_at").notNull(),
  observationCount: integer("observation_count").notNull(),
  groupCount: integer("group_count").notNull(),
  publishedGroupCount: integer("published_group_count").notNull(),
  updatedAt: timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull(),
});
