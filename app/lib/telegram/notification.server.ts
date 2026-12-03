import type { NotificationSendOutcome } from "../notifications/policy";
import type {
  NotificationEventType,
  NotificationPayloads,
} from "../notifications/types";
import { telegramApi } from "./api.server";
import { telegramEventMessage } from "./commands";
import { telegramConfig } from "./config.server";
import { getTelegramLinkForUser } from "./link.server";

/**
 * Telegram delivery for the product outbox.
 *
 * The outbox has already decided that the channel is configured and the user
 * switched it on. This module adds the one fact the outbox does not know: the
 * user may not have linked a chat. That is a terminal skip, not a failure, and
 * it never consumes the retry ladder. The message contains no token, only the
 * event and its server-built link.
 */
export async function deliverTelegramNotification(input: {
  userId: string;
  eventType: NotificationEventType;
  payload: NotificationPayloads[NotificationEventType];
}): Promise<NotificationSendOutcome> {
  if (!telegramConfig().token) {
    return { status: "skipped", reason: "unconfigured" };
  }

  const link = await getTelegramLinkForUser(input.userId);

  if (!link) return { status: "skipped", reason: "not_linked" };

  try {
    await telegramApi().sendMessage({
      chatId: link.chatId,
      text: telegramEventMessage(input.eventType, input.payload),
    });

    return { status: "sent" };
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.name : "unknown",
    };
  }
}
