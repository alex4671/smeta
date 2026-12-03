import { randomInt, randomUUID } from "node:crypto";

import { and, eq, isNull } from "drizzle-orm";

import { db } from "../db/db.server";
import { telegramLink, telegramLinkCode } from "../db/telegram-schema";
import {
  decryptTelegramChatId,
  encryptTelegramChatId,
  hashTelegramChatId,
  hashTelegramLinkCode,
} from "./chat-id.server";
import {
  formatTelegramLinkCode,
  isTelegramLinkCodeShape,
  normalizeTelegramLinkCode,
  normalizeTelegramUsername,
  TELEGRAM_LINK_CODE_LENGTH,
} from "./commands";
import { telegramConfig } from "./config.server";

/**
 * Telegram account linking.
 *
 * A code is issued in the authenticated settings page, lives for a short TTL
 * and is stored as an HMAC. The bot consumes it with /start <code>; one user
 * ends with one linked chat and one chat with one user. Rebinding from another
 * chat replaces the old row instead of adding a second one, and a spent code
 * cannot be reused. Nothing here logs a chat id or a raw code.
 */

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type IssuedTelegramLinkCode = {
  code: string;
  /** The display form, e.g. ABCDE-23456. */
  formattedCode: string;
  expiresAt: Date;
};

export type TelegramLinkStatus = {
  linked: boolean;
  username: string | null;
  linkedAt: Date | null;
};

export type TelegramChatLink = {
  userId: string;
  chatId: string;
  username: string | null;
  linkedAt: Date;
};

export type BindTelegramResult =
  | { ok: true; userId: string; alreadyLinked: boolean }
  | {
      ok: false;
      reason:
        | "invalid_code"
        | "expired_code"
        | "used_code"
        | "chat_taken"
        | "not_private";
    };

function createCode(): string {
  let code = "";

  for (let index = 0; index < TELEGRAM_LINK_CODE_LENGTH; index += 1) {
    code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }

  return code;
}

/** Issue the one active code for this user, replacing any previous one. */
export async function issueTelegramLinkCode(
  userId: string,
  now: Date = new Date(),
): Promise<IssuedTelegramLinkCode> {
  const code = createCode();
  const expiresAt = new Date(now.getTime() + telegramConfig().linkCodeTtlMs);

  db.transaction((tx) => {
    tx.delete(telegramLinkCode)
      .where(
        and(
          eq(telegramLinkCode.userId, userId),
          isNull(telegramLinkCode.usedAt),
        ),
      )
      .run();
    tx.insert(telegramLinkCode)
      .values({
        id: randomUUID(),
        userId,
        codeHash: hashTelegramLinkCode(code),
        expiresAt,
        createdAt: now,
      })
      .run();
  });

  return { code, formattedCode: formatTelegramLinkCode(code), expiresAt };
}

/**
 * Consume a code from the bot. A repeated /start with the same code from the
 * same chat is idempotent; any other reuse, an expired code or a chat already
 * linked to somebody else is a named refusal and writes nothing.
 */
export async function bindTelegramChat(input: {
  code: string;
  chatId: string;
  chatType?: string;
  username?: string | null;
  now?: Date;
}): Promise<BindTelegramResult> {
  if (input.chatType !== undefined && input.chatType !== "private") {
    return { ok: false, reason: "not_private" };
  }

  const normalized = normalizeTelegramLinkCode(input.code);

  if (!isTelegramLinkCodeShape(normalized)) {
    return { ok: false, reason: "invalid_code" };
  }

  const now = input.now ?? new Date();
  const codeHash = hashTelegramLinkCode(normalized);
  const chatHash = hashTelegramChatId(input.chatId);
  const username = normalizeTelegramUsername(input.username);
  let outcome: BindTelegramResult = { ok: false, reason: "invalid_code" };

  db.transaction((tx) => {
    const [codeRow] = tx
      .select()
      .from(telegramLinkCode)
      .where(eq(telegramLinkCode.codeHash, codeHash))
      .limit(1)
      .all();

    if (!codeRow) {
      outcome = { ok: false, reason: "invalid_code" };
      return;
    }

    const [linkedChat] = tx
      .select()
      .from(telegramLink)
      .where(eq(telegramLink.chatHash, chatHash))
      .limit(1)
      .all();

    if (linkedChat && linkedChat.userId !== codeRow.userId) {
      outcome = { ok: false, reason: "chat_taken" };
      return;
    }

    if (codeRow.usedAt !== null) {
      outcome =
        linkedChat?.userId === codeRow.userId
          ? { ok: true, userId: codeRow.userId, alreadyLinked: true }
          : { ok: false, reason: "used_code" };
      return;
    }

    if (codeRow.expiresAt.getTime() <= now.getTime()) {
      outcome = { ok: false, reason: "expired_code" };
      return;
    }

    if (linkedChat?.userId === codeRow.userId) {
      tx.update(telegramLink)
        .set({ username, updatedAt: now })
        .where(eq(telegramLink.id, linkedChat.id))
        .run();
      tx.update(telegramLinkCode)
        .set({ usedAt: now })
        .where(eq(telegramLinkCode.id, codeRow.id))
        .run();
      outcome = { ok: true, userId: codeRow.userId, alreadyLinked: true };
      return;
    }

    // A new chat replaces the user's old one; the unique user index would
    // reject a second row, and the old chat must stop receiving messages.
    tx.delete(telegramLink)
      .where(eq(telegramLink.userId, codeRow.userId))
      .run();
    tx.insert(telegramLink)
      .values({
        id: randomUUID(),
        userId: codeRow.userId,
        chatHash,
        chatIdCiphertext: encryptTelegramChatId(input.chatId),
        username,
        linkedAt: now,
      })
      .run();
    tx.update(telegramLinkCode)
      .set({ usedAt: now })
      .where(eq(telegramLinkCode.id, codeRow.id))
      .run();
    tx.delete(telegramLinkCode)
      .where(
        and(
          eq(telegramLinkCode.userId, codeRow.userId),
          isNull(telegramLinkCode.usedAt),
        ),
      )
      .run();
    outcome = { ok: true, userId: codeRow.userId, alreadyLinked: false };
  });

  return outcome;
}

export async function getTelegramLinkStatus(
  userId: string,
): Promise<TelegramLinkStatus> {
  const [row] = await db
    .select({
      username: telegramLink.username,
      linkedAt: telegramLink.linkedAt,
    })
    .from(telegramLink)
    .where(eq(telegramLink.userId, userId))
    .limit(1);

  return {
    linked: Boolean(row),
    username: row?.username ?? null,
    linkedAt: row?.linkedAt ?? null,
  };
}

/** The decrypted chat for a linked user; null when unlinked or tampered. */
export async function getTelegramLinkForUser(
  userId: string,
): Promise<TelegramChatLink | null> {
  const [row] = await db
    .select()
    .from(telegramLink)
    .where(eq(telegramLink.userId, userId))
    .limit(1);

  if (!row) return null;

  const chatId = decryptTelegramChatId(row.chatIdCiphertext);

  if (chatId === null) return null;

  return {
    userId: row.userId,
    chatId,
    username: row.username,
    linkedAt: row.linkedAt,
  };
}

export async function getTelegramLinkForChat(
  chatId: string,
): Promise<TelegramChatLink | null> {
  const [row] = await db
    .select()
    .from(telegramLink)
    .where(eq(telegramLink.chatHash, hashTelegramChatId(chatId)))
    .limit(1);

  if (!row) return null;

  const decrypted = decryptTelegramChatId(row.chatIdCiphertext);

  if (decrypted === null || decrypted !== chatId) return null;

  return {
    userId: row.userId,
    chatId: decrypted,
    username: row.username,
    linkedAt: row.linkedAt,
  };
}

/** Remove the user's link. Returns false when there was nothing to remove. */
export async function unlinkTelegram(userId: string): Promise<boolean> {
  const result = await db
    .delete(telegramLink)
    .where(eq(telegramLink.userId, userId))
    .run();

  return result.changes > 0;
}

/** The owner of a chat, used by /stop; also removes any unused codes. */
export async function unlinkTelegramByChat(
  chatId: string,
): Promise<string | null> {
  const chatHash = hashTelegramChatId(chatId);
  const [row] = await db
    .select({ userId: telegramLink.userId })
    .from(telegramLink)
    .where(eq(telegramLink.chatHash, chatHash))
    .limit(1);

  if (!row) return null;

  db.transaction((tx) => {
    tx.delete(telegramLink).where(eq(telegramLink.chatHash, chatHash)).run();
    tx.delete(telegramLinkCode)
      .where(eq(telegramLinkCode.userId, row.userId))
      .run();
  });

  return row.userId;
}
