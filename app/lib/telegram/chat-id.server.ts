import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";

/**
 * Chat ids and link codes never reach the database or a log in plain text.
 *
 * A chat id is stored twice: an HMAC for the unique lookup and an AES-256-GCM
 * ciphertext for sending. The HMAC makes "one chat, one account" a database
 * constraint without making the id recoverable; the ciphertext keeps a dump
 * from being replayed against the Bot API. The key comes from
 * TELEGRAM_LINK_SECRET, then BETTER_AUTH_SECRET, then a development fallback,
 * so a deployment that already has an auth secret needs no fourth secret.
 *
 * A linking code is short enough to type, so only its HMAC is stored. A dump
 * can therefore not be used to claim an account.
 */

const CIPHER_VERSION = "v1";
const IV_BYTES = 12;
const CHAT_CONTEXT = "smeta-telegram-chat:";
const CODE_CONTEXT = "smeta-telegram-code:";
const DRAFT_CONTEXT = "smeta-telegram-draft:";
const DEV_SECRET = "smeta-telegram-development-only";

export function telegramSecret(): string {
  return (
    process.env.TELEGRAM_LINK_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    DEV_SECRET
  );
}

function chatKey(secret: string): Buffer {
  return createHash("sha256")
    .update(CHAT_CONTEXT + secret, "utf8")
    .digest();
}

export function hashTelegramChatId(
  chatId: string,
  secret = telegramSecret(),
): string {
  return createHmac("sha256", secret)
    .update(CHAT_CONTEXT + chatId, "utf8")
    .digest("hex");
}

export function encryptTelegramChatId(
  chatId: string,
  secret = telegramSecret(),
): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", chatKey(secret), iv);
  const encrypted = Buffer.concat([
    cipher.update(chatId, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    CIPHER_VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

/** Null for a truncated, tampered or differently-keyed value. */
export function decryptTelegramChatId(
  value: string,
  secret = telegramSecret(),
): string | null {
  const parts = value.split(".");

  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) return null;

  try {
    const iv = Buffer.from(parts[1]!, "base64url");
    const tag = Buffer.from(parts[2]!, "base64url");
    const encrypted = Buffer.from(parts[3]!, "base64url");

    if (iv.length !== IV_BYTES) return null;

    const decipher = createDecipheriv("aes-256-gcm", chatKey(secret), iv);
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

export function hashTelegramLinkCode(
  code: string,
  secret = telegramSecret(),
): string {
  return createHmac("sha256", secret)
    .update(CODE_CONTEXT + code, "utf8")
    .digest("hex");
}

/**
 * A description is hashed so a repeated message can be recognised without
 * keeping the text. Case and runs of whitespace are folded first; the model
 * input is unchanged.
 */
export function hashTelegramDraftText(
  text: string,
  secret = telegramSecret(),
): string {
  const normalized = text
    .toLocaleLowerCase("ru-RU")
    .replace(/\s+/gu, " ")
    .trim();

  return createHmac("sha256", secret)
    .update(DRAFT_CONTEXT + normalized, "utf8")
    .digest("hex");
}
