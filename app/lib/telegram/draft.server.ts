import { randomUUID } from "node:crypto";

import { and, desc, eq, gte, or } from "drizzle-orm";

import { db } from "../db/db.server";
import { telegramDraftRequest } from "../db/telegram-schema";
import { hashTelegramChatId, hashTelegramDraftText } from "./chat-id.server";

/**
 * Telegram draft idempotency.
 *
 * Telegram may replay an update after a network failure, and a user may paste
 * the same description twice. The bot must not turn either into a second
 * estimate. A row is claimed before the model call with a unique Telegram
 * update id, and a successful draft is also remembered by its text hash for a
 * short window. Only hashes are stored; the description never is.
 */

/** A repeated description inside this window returns the first draft. */
export const TELEGRAM_DRAFT_REPEAT_WINDOW_MS = 2 * 60_000;

export type TelegramDraftStatus =
  | "processing"
  | "created"
  | "empty"
  | "quota"
  | "limit"
  | "failed";

export type TelegramDraftClaim =
  | { ok: true; requestId: string }
  | {
      ok: false;
      /** duplicate: same update; repeat: same text inside the window. */
      reason: "duplicate" | "repeat";
      estimateId: string | null;
    };

export async function claimTelegramDraft(input: {
  userId: string;
  chatId: string;
  updateId: number;
  messageId: number;
  text: string;
  kind?: "text" | "voice";
  now?: Date;
}): Promise<TelegramDraftClaim> {
  const now = input.now ?? new Date();
  const chatHash = hashTelegramChatId(input.chatId);

  if ((input.kind ?? "text") === "text") {
    const [repeat] = await db
      .select({ estimateId: telegramDraftRequest.estimateId })
      .from(telegramDraftRequest)
      .where(
        and(
          eq(telegramDraftRequest.chatHash, chatHash),
          eq(telegramDraftRequest.textHash, hashTelegramDraftText(input.text)),
          eq(telegramDraftRequest.status, "created"),
          gte(
            telegramDraftRequest.createdAt,
            new Date(now.getTime() - TELEGRAM_DRAFT_REPEAT_WINDOW_MS),
          ),
        ),
      )
      .orderBy(desc(telegramDraftRequest.createdAt))
      .limit(1);

    if (repeat) {
      return {
        ok: false,
        reason: "repeat",
        estimateId: repeat.estimateId,
      };
    }
  }

  const requestId = randomUUID();
  const inserted = await db
    .insert(telegramDraftRequest)
    .values({
      id: requestId,
      userId: input.userId,
      chatHash,
      updateId: input.updateId,
      messageId: input.messageId,
      textHash: hashTelegramDraftText(input.text),
      kind: input.kind ?? "text",
      status: "processing",
      createdAt: now,
    })
    .onConflictDoNothing()
    .run();

  if (inserted.changes > 0) return { ok: true, requestId };

  const [existing] = await db
    .select({ estimateId: telegramDraftRequest.estimateId })
    .from(telegramDraftRequest)
    .where(
      or(
        eq(telegramDraftRequest.updateId, input.updateId),
        and(
          eq(telegramDraftRequest.chatHash, chatHash),
          eq(telegramDraftRequest.messageId, input.messageId),
        ),
      ),
    )
    .limit(1);

  return {
    ok: false,
    reason: "duplicate",
    estimateId: existing?.estimateId ?? null,
  };
}

export async function finishTelegramDraft(input: {
  requestId: string;
  status: TelegramDraftStatus;
  estimateId?: string | null;
  now?: Date;
}): Promise<void> {
  await db
    .update(telegramDraftRequest)
    .set({
      status: input.status,
      estimateId: input.estimateId ?? null,
      updatedAt: input.now ?? new Date(),
    })
    .where(eq(telegramDraftRequest.id, input.requestId))
    .run();
}
