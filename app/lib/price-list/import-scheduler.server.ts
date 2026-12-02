import { runPriceImportTick } from "./import.server";

/**
 * The in-process import clock, modelled on the billing scheduler.
 *
 * The upload request stores the file; this interval turns a large job into a
 * preview and advances a confirmed large import one bounded pass at a time.
 * It is not a generic queue: ticket 11 owns the notification outbox, and an
 * import is a small, owner-scoped, resumable job rather than a message.
 *
 * One interval per process. Production starts it from the server build's
 * `boot` hook; the authenticated layout keeps a lazy start so
 * `react-router dev` ticks too.
 */

export const IMPORT_TICK_INTERVAL_MS = 5_000;

let timer: ReturnType<typeof setInterval> | null = null;
let lastTickAt: Date | null = null;
let lastFailureAt: Date | null = null;

export type ImportSchedulerStatus = {
  running: boolean;
  intervalMs: number;
  lastTickAt: string | null;
  lastFailureAt: string | null;
};

function logError(error: unknown): void {
  console.error(
    JSON.stringify({
      scope: "price-import",
      event: "scheduler.tick.failed",
      at: new Date().toISOString(),
      reason: error instanceof Error ? error.name : "unknown",
    }),
  );
}

async function tickOnce(): Promise<void> {
  try {
    await runPriceImportTick();
    lastTickAt = new Date();
  } catch (error) {
    lastFailureAt = new Date();
    logError(error);
  }
}

export function importSchedulerStatus(): ImportSchedulerStatus {
  return {
    running: timer !== null,
    intervalMs: IMPORT_TICK_INTERVAL_MS,
    lastTickAt: lastTickAt?.toISOString() ?? null,
    lastFailureAt: lastFailureAt?.toISOString() ?? null,
  };
}

/** Start the one interval. Every call after the first is a no-op. */
export function ensurePriceImportScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) return;

  timer = setInterval(() => {
    void tickOnce();
  }, IMPORT_TICK_INTERVAL_MS);

  (timer as unknown as { unref?: () => void }).unref?.();

  console.info(
    JSON.stringify({
      scope: "price-import",
      event: "scheduler.started",
      source,
      intervalMs: IMPORT_TICK_INTERVAL_MS,
      at: new Date().toISOString(),
    }),
  );
}

export function stopPriceImportScheduler(): void {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
}
