import { pruneEstimateImports } from "./estimate-import.server";

/**
 * The in-process clock for old-estimate import retention.
 *
 * The uploaded bytes are not stored, but the parsed preview is still user
 * data. A create sweeps old jobs too; this interval closes the gap for a user
 * who uploads once and never returns. The tick only deletes expired rows, so
 * it is safe to repeat and safe to miss.
 */

export const ESTIMATE_IMPORT_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1_000;

let timer: ReturnType<typeof setInterval> | null = null;

async function tickOnce(): Promise<void> {
  try {
    const removed = await pruneEstimateImports();

    if (removed > 0) {
      console.info(
        JSON.stringify({
          scope: "estimate-import",
          event: "scheduler.pruned",
          removed,
          at: new Date().toISOString(),
        }),
      );
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        scope: "estimate-import",
        event: "scheduler.failed",
        at: new Date().toISOString(),
        reason: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

/** Start the one interval. Every call after the first is a no-op. */
export function ensureEstimateImportScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) return;

  timer = setInterval(() => {
    void tickOnce();
  }, ESTIMATE_IMPORT_CLEANUP_INTERVAL_MS);

  (timer as unknown as { unref?: () => void }).unref?.();

  console.info(
    JSON.stringify({
      scope: "estimate-import",
      event: "scheduler.started",
      source,
      intervalMs: ESTIMATE_IMPORT_CLEANUP_INTERVAL_MS,
      at: new Date().toISOString(),
    }),
  );
}

/** Stop the interval. Used by tests and shutdown. */
export function stopEstimateImportScheduler(): void {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
}
