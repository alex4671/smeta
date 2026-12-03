import { sql } from "drizzle-orm";
import {
  blob,
  type AnySQLiteColumn,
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

 * An import is a job, not a request-scoped form. The uploaded bytes, the
 * column mapping and the parsed rows belong to it while the user looks at the
 * preview, so confirming can write exactly what was reviewed and cancelling
 * can delete one row. A file larger than the inline limit is parsed and
 * written by the in-process import tick, exactly like the billing clock, so a
 * slow import never holds an HTTP request.
 */
export type PriceImportState =
  | "pending"
  | "processing"
  | "ready"
  | "writing"
  | "completed"
  | "failed";

export type PriceImportRowStatus = "ok" | "duplicate" | "error";

/** What to do with a row whose key already exists. The form must send one. */
export type PriceImportDuplicatePolicy = "skip" | "update";

export const priceImportJob = sqliteTable(
  "price_import_job",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    /** csv | xlsx, decided from the bytes, not from the client's claim. */
    format: text("format").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** The source file, kept only for the lifetime of the job. */
    source: blob("source", { mode: "buffer" }).notNull(),
    /** JSON array of the header cells. */
    headers: text("headers").notNull(),
    /** JSON column map; null until a guess or the user's choice exists. */
    mapping: text("mapping"),
    /** The CSV delimiter that was detected, for the report. */
    delimiter: text("delimiter"),
    /** work | material used when the file has no kind column. */
    defaultKind: text("default_kind").notNull(),
    state: text("state").$type<PriceImportState>().default("pending").notNull(),
    duplicatePolicy:
      text("duplicate_policy").$type<PriceImportDuplicatePolicy>(),
    totalRows: integer("total_rows").default(0).notNull(),
    okRows: integer("ok_rows").default(0).notNull(),
    duplicateRows: integer("duplicate_rows").default(0).notNull(),
    errorRows: integer("error_rows").default(0).notNull(),
    writtenRows: integer("written_rows").default(0).notNull(),
    updatedRows: integer("updated_rows").default(0).notNull(),
    skippedRows: integer("skipped_rows").default(0).notNull(),
    failureReason: text("failure_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    processedAt: timestamp("processed_at"),
    completedAt: timestamp("completed_at"),
  },
  (table) => [
    index("price_import_job_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
    ),
    index("price_import_job_state_idx").on(table.state),
  ],
);

/**
 * One parsed line of the job. Keeping the parsed values (not only the error)
 * lets the preview and the report render the same row after a reload, and
 * `processedAt` is the batch cursor: a repeated tick never writes a line
 * twice.
 */
export const priceImportRow = sqliteTable(
  "price_import_row",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => priceImportJob.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    status: text("status").$type<PriceImportRowStatus>().notNull(),
    kind: text("kind"),
    name: text("name"),
    normalizedName: text("normalized_name"),
    unit: text("unit"),
    priceMinor: integer("price_minor"),
    costMinor: integer("cost_minor"),
    category: text("category"),
    sku: text("sku"),
    supplier: text("supplier"),
    error: text("error"),
    existingItemId: text("existing_item_id"),
    duplicateOfRow: integer("duplicate_of_row"),
    writtenItemId: text("written_item_id"),
    processedAt: timestamp("processed_at"),
  },
  (table) => [
    index("price_import_row_jobId_rowNumber_idx").on(
      table.jobId,
      table.rowNumber,
    ),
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

/**
 * A reusable set of lines — «ванная под ключ» — that can be inserted into any
 * estimate in one action. The package is a template, not a live reference: a
 * line snapshots the name, unit, client price, purchase cost, norm, waste and
 * visibility from the catalogue (or from the estimate it was saved from), and
 * keeps only a nullable link to the price item.
 *
 * Changing a price item, archiving it or deleting it therefore never rewrites
 * the package, and inserting a package never reads the current catalogue
 * price. Inserted estimate lines are new rows with new identifiers, so editing
 * a package after insertion leaves every estimate that already used it alone.
 */
export const pricePackage = sqliteTable(
  "price_package",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Optional human note shown on the package page and in the picker. */
    description: text("description").default("").notNull(),
    /** Free text grouping, like a price item's category. */
    category: text("category").default("").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("price_package_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
    ),
    index("price_package_userId_category_idx").on(table.userId, table.category),
  ],
);

export const pricePackageItem = sqliteTable(
  "price_package_item",
  {
    id: text("id").primaryKey(),
    packageId: text("package_id")
      .notNull()
      .references(() => pricePackage.id, { onDelete: "cascade" }),
    /**
     * The catalogue position the line came from. Null after the position is
     * deleted; the snapshot below still inserts correctly.
     */
    priceItemId: text("price_item_id").references(() => priceItem.id, {
      onDelete: "set null",
    }),
    /**
     * A material line points at the work line it belongs to inside the same
     * package, so insertion can rebuild the parent link with the new ids.
     */
    parentItemId: text("parent_item_id").references(
      (): AnySQLiteColumn => pricePackageItem.id,
      { onDelete: "set null" },
    ),
    /** work | material | free, matching the estimate line it becomes. */
    kind: text("kind").default("work").notNull(),
    name: text("name").notNull(),
    unit: text("unit").notNull(),
    quantityMilli: integer("quantity_milli").default(0).notNull(),
    unitPriceMinor: integer("unit_price_minor").default(0).notNull(),
    costPriceMinor: integer("cost_price_minor").default(0).notNull(),
    normQuantityMilli: integer("norm_quantity_milli").default(0).notNull(),
    wasteBasisPoints: integer("waste_basis_points").default(0).notNull(),
    clientVisible: integer("client_visible", { mode: "boolean" })
      .default(true)
      .notNull(),
    /**
     * standard | comfort | premium for a material or free line; null is a
     * common line. Insertion copies this snapshot into the estimate line.
     */
    variantGroup: text("variant_group"),
    position: integer("position").default(0).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("price_package_item_packageId_idx").on(
      table.packageId,
      table.position,
    ),
    index("price_package_item_priceItemId_idx").on(table.priceItemId),
  ],
);
