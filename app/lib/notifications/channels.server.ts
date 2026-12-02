import type { NotificationSendOutcome } from "./policy";
import { notificationChannelConfigured } from "./config.server";
import type { NotificationChannel } from "./types";

/**
 * Telegram and push are represented in the outbox from the start, but their
 * transports are later tickets. This module is the seam a ticket 25 sender
 * replaces: today it never posts anywhere.
 *
 * An unconfigured channel is a clean skip, not a failure. A configured one is
 * also a skip until the transport exists, so the outbox does not burn retries
 * on a channel that is knowingly not implemented yet.
 */
export async function deliverStubChannel(
  channel: Exclude<NotificationChannel, "email">,
): Promise<NotificationSendOutcome> {
  if (!notificationChannelConfigured(channel)) {
    return { status: "skipped", reason: "unconfigured" };
  }

  return { status: "skipped", reason: "not_implemented" };
}
