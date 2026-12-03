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
 * Telegram account linking. The bot never stores a raw chat id: the row keeps
 * an HMAC of the chat id for lookups and an AES-GCM ciphertext for sending, so
 * a database dump cannot be replayed against the bot API. One user has one
 * linked chat, and one chat belongs to one user; both rules are unique
 * indexes rather than application checks.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull();

export const telegramLink = sqliteTable(
  "telegram_link",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** HMAC-SHA-256 of the chat id; the only value used for lookup. */
    chatHash: text("chat_hash").notNull(),
    /** AES-256-GCM ciphertext of the chat id; decrypted only to send. */
    chatIdCiphertext: text("chat_id_ciphertext").notNull(),
    /** The public @username, when Telegram reports one; safe to display. */
    username: text("username"),
    linkedAt: timestamp("linked_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("telegram_link_userId_unique").on(table.userId),
    uniqueIndex("telegram_link_chatHash_unique").on(table.chatHash),
  ],
);

/**
 * One short-lived linking code. Only its HMAC is stored, so the database
 * cannot be used to claim an account; issuing a new code replaces the old one
 * and a successful bind consumes it. The row is kept after use as evidence
 * that the code was spent, which keeps a repeat /start idempotent.
 */
export const telegramLinkCode = sqliteTable(
  "telegram_link_code",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** HMAC-SHA-256 of the normalised code. */
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("telegram_link_code_hash_unique").on(table.codeHash),
    index("telegram_link_code_userId_idx").on(table.userId),
    index("telegram_link_code_expiresAt_idx").on(table.expiresAt),
  ],
);
