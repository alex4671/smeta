import {
  initializeWebhookCursor,
  runWebhookTick,
  webhookLog,
} from "./webhooks.server";

/**
 * The in-process webhook clock. It follows the billing and notification
 * schedulers: one interval per process, started at boot and lazily from the
 * authenticated layout so `react-router dev` also ticks. A disabled or broken
 * webhook never blocks the request path.
 */

const STALE_TICKS = 2;
const DEFAULT_INTERVAL_MS = 30_000;

let timer: ReturnType<typeof setInterval> | null = null;
let startedAt: Date | null = null;
let intervalMs: number | null = null;
let lastTickAt: Date | null = null;
let lastTickFailedAt: Date | null = null;

export function webhookSchedulerStatus(now: Date = new Date()) {
  const reference = lastTickAt ?? startedAt;
  const staleAfterMs = (intervalMs ?? 0) * STALE_TICKS;
  const stale =
    reference !== null &&
    staleAfterMs > 0 &&
    now.getTime() - reference.getTime() > staleAfterMs;

  return {
    running: startedAt !== null,
    intervalMs,
    startedAt: startedAt?.toISOString() ?? null,
    lastTickAt: lastTickAt?.toISOString() ?? null,
    lastTickFailedAt: lastTickFailedAt?.toISOString() ?? null,
    stale,
  };
}

function intervalFromEnv(): number {
  const raw = process.env.WEBHOOK_INTERVAL_MS?.trim();

  if (!raw) return DEFAULT_INTERVAL_MS;

  const value = Number(raw);

  return Number.isInteger(value) && value >= 1_000
    ? value
    : DEFAULT_INTERVAL_MS;
}

async function tickOnce(): Promise<void> {
  try {
    const result = await runWebhookTick();

    lastTickAt = new Date();

    if (
      result.fannedOut > 0 ||
      result.sent > 0 ||
      result.failed > 0 ||
      result.skipped > 0
    ) {
      webhookLog("webhook.tick.completed", { ...result });
    }
  } catch (error) {
    lastTickFailedAt = new Date();
    webhookLog("webhook.tick.failed", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
}

/** Start the one webhook interval. Every later call is a no-op. */
export function ensureWebhookScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) return;

  startedAt = new Date();
  intervalMs = intervalFromEnv();
  lastTickAt = null;
  lastTickFailedAt = null;

  // Pin the bookmark before the first event can happen, then tick on the
  // interval. The initial write is idempotent.
  void initializeWebhookCursor(startedAt).catch(() => {
    webhookLog("webhook.cursor.initialize_failed", { source });
  });

  timer = setInterval(() => {
    void tickOnce();
  }, intervalMs);

  (timer as unknown as { unref?: () => void }).unref?.();

  webhookLog("webhook.scheduler.started", { source, intervalMs });
}

export function stopWebhookScheduler(): void {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
  startedAt = null;
  intervalMs = null;

  webhookLog("webhook.scheduler.stopped", {});
}
