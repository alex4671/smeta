import { timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { runAiDraft, saveAiDraft } from "../ai/ai.server";
import type { AiProvider } from "../ai/provider";
import { clientIp, consumeRateLimit } from "../auth/rate-limit.server";
import { appLink } from "../auth/urls";
import {
  getEstimateForUser,
  listEstimates,
} from "../estimates/estimates.server";
import { getActiveShareLink } from "../estimates/share-token.server";
import {
  getNotificationPreferences,
  saveNotificationPreferences,
} from "../notifications/preferences.server";
import { formatRub } from "../utils/money";
import { telegramApi } from "./api.server";
import {
  parseTelegramCallback,
  parseTelegramCommand,
  telegramDraftCreatedMessage,
  telegramDraftDuplicateMessage,
  telegramDraftEmptyMessage,
  telegramDraftEstimateLimitMessage,
  telegramDraftFailedMessage,
  telegramDraftQuotaMessage,
  telegramDraftRateLimitedMessage,
  telegramEstimateKeyboard,
  telegramHelpMessage,
  telegramLinkFailureMessage,
  telegramLinkedMessage,
  telegramNoEstimatesMessage,
  telegramNoShareLinkMessage,
  telegramNotLinkedMessage,
  telegramPdfPickerMessage,
  telegramReminderMessage,
  telegramReminderPickerMessage,
  telegramStoppedMessage,
  telegramUnknownMessage,
  telegramVoiceUnsupportedMessage,
  telegramWelcomeMessage,
} from "./commands";
import { telegramConfig, type TelegramConfig } from "./config.server";
import { claimTelegramDraft, finishTelegramDraft } from "./draft.server";
import {
  bindTelegramChat,
  getTelegramLinkForChat,
  unlinkTelegramByChat,
} from "./link.server";
import type { TelegramApi, TelegramEstimateChoice } from "./types";

/**
 * The Telegram webhook.
 *
 * Telegram is the only caller. It echoes TELEGRAM_WEBHOOK_SECRET in a header,
 * so an unsigned POST never reaches the parser. Inside an update the chat is
 * the credential: every command resolves the linked user from the chat, and
 * every estimate is read scoped to that user. A callback for another account's
 * estimate is therefore indistinguishable from a missing one.
 *
 * The handler returns 200 after a handled update even when a reply could not
 * be sent: returning 500 would make Telegram replay the update and could send
 * a PDF twice. The failure is logged with names only — never a chat id, a code
 * or a message body.
 */

export type TelegramPdfSender = (input: {
  userId: string;
  estimateId: string;
  chatId: string;
  api: TelegramApi;
}) => Promise<{ ok: boolean }>;

export type TelegramWebhookDependencies = {
  api?: TelegramApi;
  now?: () => Date;
  sendPdf?: TelegramPdfSender;
  /** Fake or real model; the webhook never reaches a network in tests. */
  provider?: AiProvider;
};

const MAX_BODY_BYTES = 128 * 1024;

type LogEvent =
  | "telegram.update.received"
  | "telegram.update.ignored"
  | "telegram.link.bound"
  | "telegram.link.already"
  | "telegram.link.failed"
  | "telegram.link.unlinked"
  | "telegram.pdf.requested"
  | "telegram.pdf.sent"
  | "telegram.pdf.failed"
  | "telegram.reminder.ready"
  | "telegram.draft.created"
  | "telegram.draft.duplicate"
  | "telegram.draft.failed"
  | "telegram.draft.voice_unsupported"
  | "telegram.rate_limited"
  | "telegram.update.failed";

function log(event: LogEvent, details: Record<string, unknown> = {}): void {
  console.info(
    JSON.stringify({
      scope: "telegram",
      event,
      at: new Date().toISOString(),
      ...details,
    }),
  );
}

const chatSchema = z
  .object({
    id: z.union([z.number(), z.string()]).transform(String),
    type: z.string().optional(),
  })
  .passthrough();

const messageSchema = z
  .object({
    message_id: z.number().int().optional(),
    from: z
      .object({ username: z.string().optional() })
      .passthrough()
      .optional(),
    chat: chatSchema,
    text: z.string().max(4096).optional(),
    // Voice is accepted as a shape but not transcribed: no provider in the
    // project reads audio, so the bot says so instead of inventing a text.
    voice: z
      .object({
        file_id: z.string(),
        duration: z.number().optional(),
        mime_type: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const callbackSchema = z
  .object({
    id: z.string(),
    from: z
      .object({ username: z.string().optional() })
      .passthrough()
      .optional(),
    message: z.object({ chat: chatSchema }).passthrough().optional(),
    data: z.string().max(64).optional(),
  })
  .passthrough();

const updateSchema = z
  .object({
    update_id: z.number(),
    message: messageSchema.optional(),
    callback_query: callbackSchema.optional(),
  })
  .passthrough();

type TelegramMessage = z.infer<typeof messageSchema>;
type TelegramCallback = z.infer<typeof callbackSchema>;

type HandlerContext = {
  api: TelegramApi;
  now: Date;
  sendPdf: TelegramPdfSender;
  provider?: AiProvider;
  config: TelegramConfig;
};

function jsonOk(): Response {
  return Response.json({ ok: true });
}

function sameSecret(received: string | null, expected: string): boolean {
  if (received === null) return false;

  const left = Buffer.from(received, "utf8");
  const right = Buffer.from(expected, "utf8");

  if (left.length !== right.length) return false;

  return timingSafeEqual(left, right);
}

async function defaultSendPdf(input: {
  userId: string;
  estimateId: string;
  chatId: string;
  api: TelegramApi;
}): Promise<{ ok: boolean }> {
  const { sendEstimatePdfToChat } = await import("./pdf.server");

  return sendEstimatePdfToChat(input);
}

async function estimateChoices(
  userId: string,
): Promise<TelegramEstimateChoice[]> {
  const rows = await listEstimates(userId);

  return rows
    .filter((row) => row.status !== "archived")
    .slice(0, 5)
    .map((row) => ({
      id: row.id,
      title: row.title,
      totalLabel: formatRub(row.totalMinor),
    }));
}

function chatRateLimited(
  chatId: string,
  config: TelegramConfig,
  now: Date,
): boolean {
  const result = consumeRateLimit(
    "telegram:chat:" + chatId,
    { limit: config.messagesPerMinute, windowMs: 60_000 },
    now.getTime(),
  );

  if (!result.allowed) {
    log("telegram.rate_limited", { scope: "chat" });
  }

  return !result.allowed;
}

/**
 * A draft spends a model call and an estimate, so it has a slower budget than
 * an ordinary command. Exceeding it is a named reply, never a silent drop.
 */
function draftRateLimited(
  chatId: string,
  config: TelegramConfig,
  now: Date,
): boolean {
  const result = consumeRateLimit(
    "telegram:draft:" + chatId,
    { limit: config.draftsPerHour, windowMs: 60 * 60_000 },
    now.getTime(),
  );

  if (!result.allowed) {
    log("telegram.rate_limited", { scope: "draft" });
  }

  return !result.allowed;
}

async function enableTelegramNotifications(userId: string): Promise<void> {
  const preferences = await getNotificationPreferences(userId);

  if (preferences.telegramEnabled) return;

  await saveNotificationPreferences(userId, {
    ...preferences,
    telegramEnabled: true,
  });
}

async function handleStart(
  context: HandlerContext,
  message: TelegramMessage,
  code: string | null,
): Promise<void> {
  const chatId = message.chat.id;

  if (code === null) {
    await context.api.sendMessage({
      chatId,
      text: telegramWelcomeMessage(),
    });
    return;
  }

  const result = await bindTelegramChat({
    code,
    chatId,
    chatType: message.chat.type,
    username: message.from?.username ?? null,
    now: context.now,
  });

  if (!result.ok) {
    log("telegram.link.failed", { reason: result.reason });
    await context.api.sendMessage({
      chatId,
      text: telegramLinkFailureMessage(result.reason),
    });
    return;
  }

  if (!result.alreadyLinked) await enableTelegramNotifications(result.userId);

  log(result.alreadyLinked ? "telegram.link.already" : "telegram.link.bound", {
    userId: result.userId,
  });
  await context.api.sendMessage({
    chatId,
    text: telegramLinkedMessage(result.alreadyLinked),
  });
}

async function sendEstimatePicker(
  context: HandlerContext,
  chatId: string,
  kind: "pdf" | "remind",
): Promise<void> {
  const link = await getTelegramLinkForChat(chatId);

  if (!link) {
    await context.api.sendMessage({
      chatId,
      text: telegramNotLinkedMessage(),
    });
    return;
  }

  const estimates = await estimateChoices(link.userId);

  if (estimates.length === 0) {
    await context.api.sendMessage({
      chatId,
      text: telegramNoEstimatesMessage(),
    });
    return;
  }

  await context.api.sendMessage({
    chatId,
    text:
      kind === "pdf"
        ? telegramPdfPickerMessage()
        : telegramReminderPickerMessage(),
    replyMarkup: telegramEstimateKeyboard(kind, estimates),
  });
}

async function handleVoice(
  context: HandlerContext,
  chatId: string,
): Promise<void> {
  const link = await getTelegramLinkForChat(chatId);

  if (!link) {
    await context.api.sendMessage({
      chatId,
      text: telegramNotLinkedMessage(),
    });
    return;
  }

  // No provider in the project implements speech-to-text. Saying so is the
  // honest answer; a fake recognition would put invented work into a draft.
  log("telegram.draft.voice_unsupported", { userId: link.userId });
  await context.api.sendMessage({
    chatId,
    text: telegramVoiceUnsupportedMessage(),
  });
}

async function handleDraftText(
  context: HandlerContext,
  message: TelegramMessage,
  updateId: number,
  text: string,
): Promise<void> {
  const chatId = message.chat.id;
  const link = await getTelegramLinkForChat(chatId);

  if (!link) {
    await context.api.sendMessage({
      chatId,
      text: telegramNotLinkedMessage(),
    });
    return;
  }

  if (draftRateLimited(chatId, context.config, context.now)) {
    await context.api.sendMessage({
      chatId,
      text: telegramDraftRateLimitedMessage(),
    });
    return;
  }

  const claim = await claimTelegramDraft({
    userId: link.userId,
    chatId,
    updateId,
    messageId: message.message_id ?? updateId,
    text,
    now: context.now,
  });

  if (!claim.ok) {
    log("telegram.draft.duplicate", {
      userId: link.userId,
      reason: claim.reason,
    });
    await context.api.sendMessage({
      chatId,
      text: telegramDraftDuplicateMessage(
        claim.estimateId ? appLink("/estimates/" + claim.estimateId) : null,
      ),
    });
    return;
  }

  try {
    const result = await runAiDraft(
      link.userId,
      { description: text.slice(0, 4_000), answers: "", final: true },
      context.provider ? { provider: context.provider } : {},
    );

    if (!result.ok) {
      await finishTelegramDraft({
        requestId: claim.requestId,
        status:
          result.reason === "quota"
            ? "quota"
            : result.reason === "invalid"
              ? "empty"
              : "failed",
        now: context.now,
      });

      const reply =
        result.reason === "quota"
          ? telegramDraftQuotaMessage(result.quota)
          : result.reason === "invalid"
            ? result.message
            : telegramDraftFailedMessage();

      await context.api.sendMessage({ chatId, text: reply });
      return;
    }

    if (result.draft.lines.length === 0) {
      await finishTelegramDraft({
        requestId: claim.requestId,
        status: "empty",
        now: context.now,
      });
      await context.api.sendMessage({
        chatId,
        text: telegramDraftEmptyMessage(result.draft.questions),
      });
      return;
    }

    const saved = await saveAiDraft(link.userId, {
      title: result.draft.title,
      lines: result.draft.lines.map((line) => ({
        priceItemId: line.priceItemId,
        kind: line.kind,
        name: line.name,
        unit: line.unit,
        quantityMilli: line.quantityMilli,
        unitPriceMinor: line.priceMinor ?? 0,
        section: line.section,
      })),
    });

    if (!saved.ok) {
      await finishTelegramDraft({
        requestId: claim.requestId,
        status: saved.reason === "limit" ? "limit" : "empty",
        now: context.now,
      });

      await context.api.sendMessage({
        chatId,
        text:
          saved.reason === "limit"
            ? telegramDraftEstimateLimitMessage(saved.access?.limit ?? 3)
            : telegramDraftEmptyMessage([]),
      });
      return;
    }

    const estimate = await getEstimateForUser(link.userId, saved.estimateId);

    await finishTelegramDraft({
      requestId: claim.requestId,
      status: "created",
      estimateId: saved.estimateId,
      now: context.now,
    });

    const proposedCount = result.draft.lines.filter(
      (line) => line.source === "proposed",
    ).length;

    log("telegram.draft.created", {
      userId: link.userId,
      estimateId: saved.estimateId,
      proposedCount,
    });

    await context.api.sendMessage({
      chatId,
      text: telegramDraftCreatedMessage({
        title: estimate?.title ?? result.draft.title,
        totalLabel: formatRub(estimate?.totalMinor ?? 0),
        url: appLink("/estimates/" + saved.estimateId),
        questions: result.draft.questions,
        proposedCount,
      }),
    });
  } catch (error) {
    log("telegram.draft.failed", {
      userId: link.userId,
      reason: error instanceof Error ? error.name : "unknown",
    });
    await finishTelegramDraft({
      requestId: claim.requestId,
      status: "failed",
      now: context.now,
    }).catch(() => undefined);
    await context.api.sendMessage({
      chatId,
      text: telegramDraftFailedMessage(),
    });
  }
}

async function handleMessage(
  context: HandlerContext,
  message: TelegramMessage,
  updateId: number,
): Promise<void> {
  const chatId = message.chat.id;

  if (chatRateLimited(chatId, context.config, context.now)) return;

  const text = (message.text ?? "").trim();

  if (text.length === 0) {
    if (message.voice) {
      await handleVoice(context, chatId);
      return;
    }

    await context.api.sendMessage({
      chatId,
      text: telegramUnknownMessage(),
    });
    return;
  }

  if (!text.startsWith("/")) {
    await handleDraftText(context, message, updateId, text);
    return;
  }

  const command = parseTelegramCommand(text);

  switch (command.kind) {
    case "start":
      await handleStart(context, message, command.code);
      return;
    case "pdf":
      await sendEstimatePicker(context, chatId, "pdf");
      return;
    case "remind":
      await sendEstimatePicker(context, chatId, "remind");
      return;
    case "stop": {
      const userId = await unlinkTelegramByChat(chatId);

      if (userId === null) {
        await context.api.sendMessage({
          chatId,
          text: telegramNotLinkedMessage(),
        });
        return;
      }

      const preferences = await getNotificationPreferences(userId);

      if (preferences.telegramEnabled) {
        await saveNotificationPreferences(userId, {
          ...preferences,
          telegramEnabled: false,
        });
      }

      log("telegram.link.unlinked", { userId });
      await context.api.sendMessage({
        chatId,
        text: telegramStoppedMessage(),
      });
      return;
    }
    case "help":
      await context.api.sendMessage({
        chatId,
        text: telegramHelpMessage(),
      });
      return;
    case "unknown":
      await context.api.sendMessage({
        chatId,
        text: telegramUnknownMessage(),
      });
  }
}

async function handleCallback(
  context: HandlerContext,
  callback: TelegramCallback,
): Promise<void> {
  const chatId = callback.message?.chat.id;

  if (!chatId) {
    await context.api.answerCallbackQuery({
      callbackQueryId: callback.id,
      text: "Сообщение устарело. Откройте меню заново.",
    });
    return;
  }

  if (chatRateLimited(chatId, context.config, context.now)) {
    await context.api.answerCallbackQuery({
      callbackQueryId: callback.id,
      text: "Слишком много запросов. Попробуйте позже.",
    });
    return;
  }

  const action = parseTelegramCallback(callback.data);

  if (!action) {
    await context.api.answerCallbackQuery({
      callbackQueryId: callback.id,
      text: "Неизвестная команда.",
    });
    return;
  }

  const link = await getTelegramLinkForChat(chatId);

  if (!link) {
    await context.api.answerCallbackQuery({
      callbackQueryId: callback.id,
      text: telegramNotLinkedMessage(),
    });
    return;
  }

  const estimate = await getEstimateForUser(link.userId, action.estimateId);

  if (!estimate) {
    await context.api.answerCallbackQuery({
      callbackQueryId: callback.id,
      text: "Смета не найдена.",
    });
    return;
  }

  if (action.kind === "pdf") {
    await context.api.answerCallbackQuery({
      callbackQueryId: callback.id,
      text: "Отправляю PDF.",
    });
    log("telegram.pdf.requested", {
      userId: link.userId,
      estimateId: action.estimateId,
    });

    const sent = await context.sendPdf({
      userId: link.userId,
      estimateId: action.estimateId,
      chatId,
      api: context.api,
    });

    if (sent.ok) {
      log("telegram.pdf.sent", {
        userId: link.userId,
        estimateId: action.estimateId,
      });
    } else {
      log("telegram.pdf.failed", {
        userId: link.userId,
        estimateId: action.estimateId,
        reason: "not_found",
      });
    }
    return;
  }

  const share = await getActiveShareLink(action.estimateId);

  if (!share?.token) {
    await context.api.answerCallbackQuery({
      callbackQueryId: callback.id,
      text: "Нет активной ссылки.",
    });
    await context.api.sendMessage({
      chatId,
      text: telegramNoShareLinkMessage(),
    });
    return;
  }

  await context.api.answerCallbackQuery({
    callbackQueryId: callback.id,
    text: "Напоминание готово.",
  });
  await context.api.sendMessage({
    chatId,
    text: telegramReminderMessage({
      title: estimate.title,
      totalLabel: formatRub(estimate.totalMinor),
      url: appLink("/s/" + share.token),
    }),
  });
  log("telegram.reminder.ready", {
    userId: link.userId,
    estimateId: action.estimateId,
  });
}

export async function handleTelegramWebhook(
  request: Request,
  dependencies: TelegramWebhookDependencies = {},
): Promise<Response> {
  if (request.method.toUpperCase() !== "POST") {
    return new Response("Метод не поддерживается.", {
      status: 405,
      headers: { Allow: "POST" },
    });
  }

  const config = telegramConfig();

  if (!config.token) {
    return new Response("Not Found", { status: 404 });
  }

  if (!config.webhookSecret) {
    return new Response("Telegram webhook is not configured.", {
      status: 503,
    });
  }

  if (
    !sameSecret(
      request.headers.get("x-telegram-bot-api-secret-token"),
      config.webhookSecret,
    )
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const now = dependencies.now?.() ?? new Date();
  const ipLimit = consumeRateLimit(
    "telegram:webhook:" + clientIp(request),
    { limit: config.webhookRateLimitPerMinute, windowMs: 60_000 },
    now.getTime(),
  );

  if (!ipLimit.allowed) {
    log("telegram.rate_limited", { scope: "ip" });
    return jsonOk();
  }

  const raw = await request.text();

  if (raw.length > MAX_BODY_BYTES) {
    return new Response("Payload too large.", { status: 413 });
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  const update = updateSchema.safeParse(parsed);

  if (!update.success) {
    return new Response("Bad Request", { status: 400 });
  }

  const context: HandlerContext = {
    api: dependencies.api ?? telegramApi(),
    now,
    sendPdf: dependencies.sendPdf ?? defaultSendPdf,
    provider: dependencies.provider,
    config,
  };

  try {
    if (update.data.message) {
      await handleMessage(context, update.data.message, update.data.update_id);
    } else if (update.data.callback_query) {
      await handleCallback(context, update.data.callback_query);
    } else {
      log("telegram.update.ignored", { updateId: update.data.update_id });
    }
  } catch (error) {
    log("telegram.update.failed", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  }

  return jsonOk();
}
