import type { NotificationSendOutcome } from "./policy";
import { notificationChannelConfigured } from "./config.server";

/**
 * Web push is represented in the outbox from the start, but its transport is
 * a later ticket. Telegram has its own sender in app/lib/telegram; this module
 * is only the push seam.
 *
 * An unconfigured channel is a clean skip, not a failure. A configured push is
 * also a skip until the transport exists, so the outbox does not burn retries
 * on a channel that is knowingly not implemented yet.
 */
export async function deliverStubChannel(
  channel: "push",
): Promise<NotificationSendOutcome> {
  if (!notificationChannelConfigured(channel)) {
    return { status: "skipped", reason: "unconfigured" };
  }

  return { status: "skipped", reason: "not_implemented" };
}
