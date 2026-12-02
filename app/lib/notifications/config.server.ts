import type { NotificationChannel } from "./types";

/**
 * Notification configuration, read fresh on every call. The app must boot
 * without any channel credentials: an unconfigured channel is skipped, never
 * an error. The tick interval, the lease and the digest period are settings
 * rather than constants so a test or an operator can tune them without a
 * module-registry reset.
 */

export type NotificationConfig = {
  intervalMs: number;
  leaseMs: number;
  batchSize: number;
  maxAttempts: number;
  digestIntervalMs: number;
  rateLimitPerHour: number;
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

export function notificationConfig(): NotificationConfig {
  return {
    intervalMs: integerEnv("NOTIFICATION_INTERVAL_MS", 60_000, { min: 1_000 }),
    leaseMs: integerEnv("NOTIFICATION_LEASE_MS", 2 * 60_000, { min: 1_000 }),
    batchSize: integerEnv("NOTIFICATION_BATCH_SIZE", 25, { min: 1 }),
    maxAttempts: integerEnv("NOTIFICATION_MAX_ATTEMPTS", 5, { min: 1 }),
    digestIntervalMs: integerEnv(
      "NOTIFICATION_DIGEST_INTERVAL_MS",
      24 * 60 * 60_000,
      { min: 60_000 },
    ),
    rateLimitPerHour: integerEnv("NOTIFICATION_RATE_LIMIT_PER_HOUR", 20, {
      min: 0,
    }),
  };
}

/** Nightmail needs both values before an email delivery can be attempted. */
export function notificationEmailConfigured(): boolean {
  return Boolean(
    stringEnv("NIGHTMAIL_API_KEY") && stringEnv("NIGHTMAIL_FROM_EMAIL"),
  );
}

/**
 * Ticket 25 owns the Telegram bot. Until then the token only tells the
 * outbox that the channel is configured; the sender itself is a stub.
 */
export function notificationTelegramConfigured(): boolean {
  return Boolean(stringEnv("TELEGRAM_BOT_TOKEN"));
}

/** Web push needs a VAPID key pair; the stub never sends a request yet. */
export function notificationPushConfigured(): boolean {
  return Boolean(
    stringEnv("WEB_PUSH_PUBLIC_KEY") && stringEnv("WEB_PUSH_PRIVATE_KEY"),
  );
}

export function notificationChannelConfigured(
  channel: NotificationChannel,
): boolean {
  switch (channel) {
    case "email":
      return notificationEmailConfigured();
    case "telegram":
      return notificationTelegramConfigured();
    case "push":
      return notificationPushConfigured();
  }
}
