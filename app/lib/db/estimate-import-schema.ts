import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * One old-estimate import: the parsed preview and the user who reviewed it.
 *
 * The uploaded bytes are read inside the upload request and are not stored.
 * Only the parsed rows survive, so a reload shows the same preview and a
 * cancel deletes one row instead of a file. The rows are user data: they are
 * removed with the job, after the documented retention, and after a confirmed
 * write.
 */
export const estimateImportJob = sqliteTable(
  "estimate_import_job",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The original name with its path stripped; never a filesystem path. */
    fileName: text("file_name").notNull(),
    /** csv | xlsx, decided from the bytes and the extension. */
    format: text("format").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").default(0).notNull(),
    /** The default estimate title, derived from the file name. */
    title: text("title").notNull(),
    /** Zero-based index of the row the labels were read from. */
    headerRow: integer("header_row").default(0).notNull(),
    /** JSON array of header cells, for the preview and support. */
    headers: text("headers").default("[]").notNull(),
    /** JSON column map: name, unit, quantity, price, section, kind. */
    columns: text("columns").notNull(),
    /** A note about truncation or a deterministic fallback; never a document. */
    note: text("note"),
    totalRows: integer("total_rows").default(0).notNull(),
    okRows: integer("ok_rows").default(0).notNull(),
    duplicateRows: integer("duplicate_rows").default(0).notNull(),
    errorRows: integer("error_rows").default(0).notNull(),
    /** local | deepseek; null when the deterministic labels were enough. */
    provider: text("provider"),
    model: text("model"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
      .notNull(),
  },
  (table) => [
    index("estimate_import_job_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);

export const estimateImportRow = sqliteTable(
  "estimate_import_row",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => estimateImportJob.id, { onDelete: "cascade" }),
    /** The raw spreadsheet row number the user sees in a report. */
    rowNumber: integer("row_number").notNull(),
    position: integer("position").default(0).notNull(),
    /** work | material. */
    kind: text("kind").notNull(),
    name: text("name").default("").notNull(),
    unit: text("unit").default("").notNull(),
    /** The raw cell text, kept so an invalid value is never rounded away. */
    quantity: text("quantity").default("").notNull(),
    price: text("price").default("").notNull(),
    section: text("section").default("").notNull(),
    /** ok | duplicate | error; recomputed on every edit and confirm. */
    status: text("status").default("ok").notNull(),
    error: text("error"),
    /** A catalogue position the line duplicates, if any. */
    existingPriceItemId: text("existing_price_item_id"),
    /** An earlier row in the same file this line repeats, if any. */
    duplicateOfRow: integer("duplicate_of_row"),
    /** The review choice; only a ticked row is written. */
    accepted: integer("accepted", { mode: "boolean" }).default(true).notNull(),
  },
  (table) => [
    index("estimate_import_row_jobId_position_idx").on(
      table.jobId,
      table.position,
    ),
  ],
);

export type EstimateImportJobRow = typeof estimateImportJob.$inferSelect;
export type EstimateImportLineRow = typeof estimateImportRow.$inferSelect;
