import type { Route } from "./+types/api.webhooks.telegram";
import { handleTelegramWebhook } from "../lib/telegram/webhook.server";

/**
 * Telegram bot update endpoint. A resource route: no component, and the
 * handler's response is sent as-is.
 *
 * The handler answers a non-POST with 405 and refuses an update whose
 * X-Telegram-Bot-Api-Secret-Token does not match TELEGRAM_WEBHOOK_SECRET. The
 * Bot API is called only from the server modules behind the `TelegramApi`
 * interface; tests replace that interface with a fake.
 */
export function loader({ request }: Route.LoaderArgs) {
  return handleTelegramWebhook(request);
}

export function action({ request }: Route.ActionArgs) {
  return handleTelegramWebhook(request);
}
