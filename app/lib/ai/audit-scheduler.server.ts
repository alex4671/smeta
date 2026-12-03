import { pruneEstimateAudits } from "./audit.server";

/**
 * The in-process clock for estimate audit retention.
 *
 * An uploaded document is user data, so it is not kept forever. A create also
 * sweeps old rows, but a visitor who uploads once and never returns would
 * otherwise leave a row behind; this interval closes that gap. The tick only
 * deletes expired rows, so it is safe to repeat and safe to miss.
 */

export const AUDIT_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1_000;

let timer: ReturnType<typeof setInterval> | null = null;

async function tickOnce(): Promise<void> {
  try {
    const removed = await pruneEstimateAudits();

    if (removed > 0) {
      console.info(
        JSON.stringify({
          scope: "estimate-audit",
          event: "scheduler.pruned",
          removed,
          at: new Date().toISOString(),
        }),
      );
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        scope: "estimate-audit",
        event: "scheduler.failed",
        at: new Date().toISOString(),
        reason: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

/** Start the one interval. Every call after the first is a no-op. */
export function ensureAuditScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) return;

  timer = setInterval(() => {
    void tickOnce();
  }, AUDIT_CLEANUP_INTERVAL_MS);

  (timer as unknown as { unref?: () => void }).unref?.();

  console.info(
    JSON.stringify({
      scope: "estimate-audit",
      event: "scheduler.started",
      source,
      intervalMs: AUDIT_CLEANUP_INTERVAL_MS,
      at: new Date().toISOString(),
    }),
  );
}

/** Stop the interval. Used by tests and shutdown. */
export function stopAuditScheduler(): void {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
}
