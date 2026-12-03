import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * Floor-plan tables: one uploaded plan and the rooms the contractor confirmed.
 *
 * The plan file is user data, not a public asset. It lives under the writable
 * upload directory (never public/) with a generated key, and the row is
 * deleted together with the file after the retention window. The rooms are a
 * draft the contractor edits by hand: the product does not claim to recognise
 * a photo or a PDF, and every room keeps the measurements exactly as typed.
 *
 * Areas are integer thousandths of a square metre, matching quantity
 * thousandths in the estimate domain: 20.5 m² is 20500.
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

export const floorPlan = sqliteTable(
  "floor_plan",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** A human name; defaults to the uploaded file name or "Планировка". */
    title: text("title").notNull(),
    /** The original name, stripped of its path; null for manual plans. */
    fileName: text("file_name"),
    /** image/jpeg | image/png | image/webp | application/pdf; null if none. */
    mimeType: text("mime_type"),
    /** Decoded file size in bytes; 0 when the plan has no file. */
    sizeBytes: integer("size_bytes").default(0).notNull(),
    /** A generated key inside the upload directory; never a user filename. */
    storageKey: text("storage_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("floor_plan_userId_createdAt_idx").on(table.userId, table.createdAt),
  ],
);

export const floorRoom = sqliteTable(
  "floor_room",
  {
    id: text("id").primaryKey(),
    planId: text("plan_id")
      .notNull()
      .references(() => floorPlan.id, { onDelete: "cascade" }),
    /** The room name as the contractor typed it, e.g. "Гостиная". */
    name: text("name").notNull(),
    /** Integer thousandths of a square metre: 20.5 m² is 20500. */
    areaMilli: integer("area_milli").default(0).notNull(),
    /** Openings counted by kind; the quantity a "шт." work consumes. */
    doors: integer("doors").default(0).notNull(),
    windows: integer("windows").default(0).notNull(),
    arches: integer("arches").default(0).notNull(),
    position: integer("position").default(0).notNull(),
  },
  (table) => [
    index("floor_room_planId_position_idx").on(table.planId, table.position),
  ],
);
