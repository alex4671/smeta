import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * First-run progress that cannot be derived from the domain rows.
 *
 * The other checklist steps are read from real evidence — an estimate exists,
 * a price item was inserted, a share link was issued — so this table only has
 * to remember a PDF download. It is a small per-user row, not an event log.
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

export const onboardingProgress = sqliteTable("onboarding_progress", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  pdfDownloadedAt: timestamp("pdf_downloaded_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
