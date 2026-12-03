import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * Client and object cards, one owner per row.
 *
 * An estimate references a card but keeps its own client_name, client_phone,
 * object_name and address as a snapshot: the card is the source of truth for
 * the history, the debt and the duplicate warning, while the document text is
 * what the PDF and the public page render. Renaming a card changes future
 * snapshots, never an already issued document.
 *
 * The SQL table is named "object" because that is the domain word; the export
 * is siteObject so it never reads like the JavaScript Object.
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

export const client = sqliteTable(
  "client",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Free text, 1–200 characters; duplicates are allowed and only warned. */
    name: text("name").notNull(),
    phone: text("phone"),
    /** Internal note; never shown to the customer. */
    note: text("note").default("").notNull(),
    /** What the contractor plans to do next, e.g. "Позвонить в пятницу". */
    nextAction: text("next_action").default("").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("client_userId_updatedAt_idx").on(table.userId, table.updatedAt),
    index("client_userId_name_idx").on(table.userId, table.name),
  ],
);

export const siteObject = sqliteTable(
  "object",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address"),
    /** The usual client of this site; the estimate keeps its own snapshot. */
    clientId: text("client_id").references(() => client.id, {
      onDelete: "set null",
    }),
    note: text("note").default("").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("object_userId_updatedAt_idx").on(table.userId, table.updatedAt),
    index("object_userId_clientId_idx").on(table.userId, table.clientId),
  ],
);
