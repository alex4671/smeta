import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { estimate } from "./estimates-schema";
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

/**
 * One bot message that asked for an AI draft. The row is the webhook's
 * idempotency guard: Telegram may replay an update, and a user may send the
 * same long description twice. A unique update id makes a replay a no-op, and
 * the text hash catches a repeat inside a short window, so neither path can
 * silently create a second estimate. The description itself is not stored,
 * only its HMAC.
 */
export const telegramDraftRequest = sqliteTable(
  "telegram_draft_request",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    chatHash: text("chat_hash").notNull(),
    updateId: integer("update_id").notNull(),
    messageId: integer("message_id").notNull(),
    /** HMAC-SHA-256 of the normalised description; the text is not stored. */
    textHash: text("text_hash").notNull(),
    /** text | voice; voice is recorded only when it was actually attempted. */
    kind: text("kind").default("text").notNull(),
    /** processing | created | empty | quota | limit | failed */
    status: text("status").default("processing").notNull(),
    estimateId: text("estimate_id").references(() => estimate.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("telegram_draft_request_updateId_unique").on(table.updateId),
    uniqueIndex("telegram_draft_request_chat_message_unique").on(
      table.chatHash,
      table.messageId,
    ),
    index("telegram_draft_request_chat_created_idx").on(
      table.chatHash,
      table.createdAt,
    ),
    index("telegram_draft_request_chat_text_idx").on(
      table.chatHash,
      table.textHash,
      table.createdAt,
    ),
    index("telegram_draft_request_userId_idx").on(table.userId),
  ],
);
