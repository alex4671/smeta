import { notificationConfig } from "./config.server";
import { notificationLog, runNotificationTick } from "./outbox.server";

/**
 * The in-process notification clock.
 *
 * It follows the billing scheduler's shape: one interval per process, started
 * from the server build's boot hook and lazily from the authenticated layout
 * so `react-router dev` also ticks. It is independent of billing: a failed or
 * unconfigured billing tick must not stop product notifications, and the
 * outbox never sends billing mail.
 */

/** Two missed intervals is late enough to show in the health probe. */
const STALE_TICKS = 2;

let timer: ReturnType<typeof setInterval> | null = null;
let startedAt: Date | null = null;
let intervalMs: number | null = null;
let lastTickAt: Date | null = null;
let lastTickFailedAt: Date | null = null;

export type NotificationSchedulerStatus = {
  running: boolean;
  intervalMs: number | null;
  startedAt: string | null;
  lastTickAt: string | null;
  lastTickFailedAt: string | null;
  stale: boolean;
};

export function notificationSchedulerStatus(
  now: Date = new Date(),
): NotificationSchedulerStatus {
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

async function tickOnce(): Promise<void> {
  try {
    const result = await runNotificationTick();

    lastTickAt = new Date();

    if (result.sent > 0 || result.failed > 0 || result.digests > 0) {
      notificationLog("notification.tick.completed", { ...result });
    }
  } catch (error) {
    lastTickFailedAt = new Date();
    notificationLog("notification.tick.failed", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
}

/**
 * Start the one notification interval. Safe to call at boot and on every
 * authenticated request: the timer latch makes every call after the first a
 * no-op.
 */
export function ensureNotificationScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) return;

  const config = notificationConfig();

  startedAt = new Date();
  intervalMs = config.intervalMs;
  lastTickAt = null;
  lastTickFailedAt = null;

  timer = setInterval(() => {
    void tickOnce();
  }, intervalMs);

  (timer as unknown as { unref?: () => void }).unref?.();

  notificationLog("notification.scheduler.started", {
    source,
    intervalMs,
  });
}

/** Stop the interval. Used by tests and process shutdown. */
export function stopNotificationScheduler(): void {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
  startedAt = null;
  intervalMs = null;

  notificationLog("notification.scheduler.stopped", {});
}
