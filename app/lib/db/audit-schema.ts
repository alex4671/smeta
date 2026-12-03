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
 * One AI audit of an estimate: an uploaded file, a pasted table or one of the
 * owner's saved estimates. The row keeps the normalized lines and the report
 * that was produced from them, so the free summary and the paid full report
 * read the same snapshot instead of re-parsing a file.
 *
 * The public link is a secret in the URL. Only its SHA-256 hash is stored, as
 * with a share link, so a database read cannot reconstruct the address. An
 * anonymous row has no owner until a signed-in visitor claims it while opening
 * the full report; a claimed row answers another account with 404.
 *
 * Retention: uploaded documents are user data, so a row is deleted after
 * {@link ESTIMATE_AUDIT_RETENTION_DAYS}. The source bytes are never stored:
 * only parsed lines, which is enough for the report and much less data.
 */
export const ESTIMATE_AUDIT_RETENTION_DAYS = 30;

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

export const estimateAudit = sqliteTable(
  "estimate_audit",
  {
    id: text("id").primaryKey(),
    /** SHA-256 hex of the token in the public URL. */
    tokenHash: text("token_hash").notNull(),
    /** Null for a lead-magnet audit created before sign-up. */
    userId: text("user_id").references(() => user.id, {
      onDelete: "cascade",
    }),
    /** text | csv | xlsx | own. */
    source: text("source").notNull(),
    fileName: text("file_name").default("").notNull(),
    /** The document title as the visitor typed it; never sent to a model. */
    title: text("title").default("").notNull(),
    /** Federal-subject code from price-index/regions.ts, when chosen. */
    region: text("region"),
    /** AuditInputJson: normalized lines and the declared total. */
    inputJson: text("input_json").notNull(),
    /** AuditReport: deterministic facts, assumptions and questions. */
    reportJson: text("report_json").notNull(),
    /** The provider-enriched report once the paid full report is opened. */
    fullJson: text("full_json"),
    fullAt: timestamp("full_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("estimate_audit_tokenHash_unique").on(table.tokenHash),
    index("estimate_audit_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
    ),
    index("estimate_audit_createdAt_idx").on(table.createdAt),
  ],
);
