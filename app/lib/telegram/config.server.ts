/**
 * Telegram configuration, read fresh on every call. The app boots without a
 * bot: an unconfigured channel is skipped, and the webhook endpoint answers
 * `not configured` instead of pretending to accept updates.
 *
 * The bot token is the only secret the Bot API needs. It is read from the
 * environment and never stored, logged or sent to the browser. The webhook
 * secret is the second credential: Telegram echoes it in a header, and the
 * route refuses a request without it.
 */

export type TelegramConfig = {
  token: string | null;
  webhookSecret: string | null;
  botUsername: string | null;
  apiBaseUrl: string;
  linkCodeTtlMs: number;
  linkCodesPerHour: number;
  messagesPerMinute: number;
  webhookRateLimitPerMinute: number;
  draftsPerHour: number;
};

function stringEnv(name: string): string | null {
  const value = process.env[name]?.trim();

  return value ? value : null;
}

function integerEnv(
  name: string,
  fallback: number,
  { min = 0 }: { min?: number } = {},
): number {
  const raw = stringEnv(name);
  if (!raw) return fallback;

  const value = Number(raw);

  return Number.isInteger(value) && value >= min ? value : fallback;
}

export function telegramConfig(): TelegramConfig {
  return {
    token: stringEnv("TELEGRAM_BOT_TOKEN"),
    webhookSecret: stringEnv("TELEGRAM_WEBHOOK_SECRET"),
    botUsername: stringEnv("TELEGRAM_BOT_USERNAME"),
    apiBaseUrl: (
      stringEnv("TELEGRAM_API_URL") ?? "https://api.telegram.org"
    ).replace(/\/+$/, ""),
    linkCodeTtlMs: integerEnv("TELEGRAM_LINK_CODE_TTL_MS", 15 * 60_000, {
      min: 60_000,
    }),
    linkCodesPerHour: integerEnv("TELEGRAM_LINK_CODES_PER_HOUR", 5, {
      min: 1,
    }),
    messagesPerMinute: integerEnv("TELEGRAM_MESSAGES_PER_MINUTE", 30, {
      min: 1,
    }),
    webhookRateLimitPerMinute: integerEnv(
      "TELEGRAM_WEBHOOK_RATE_LIMIT_PER_MINUTE",
      120,
      { min: 1 },
    ),
    // A model call is far more expensive than a command reply, so drafts get
    // their own budget beside the per-minute chat limit.
    draftsPerHour: integerEnv("TELEGRAM_DRAFTS_PER_HOUR", 10, { min: 1 }),
  };
}

/** The outbox needs a token before it creates a pending Telegram delivery. */
export function telegramBotConfigured(): boolean {
  return telegramConfig().token !== null;
}

/** The webhook needs both the token and the secret it compares. */
export function telegramWebhookConfigured(): boolean {
  const config = telegramConfig();

  return config.token !== null && config.webhookSecret !== null;
}
