import { pruneFloorPlans } from "./floor-plan.server";

/**
 * The in-process clock for floor-plan retention.
 *
 * A plan file is user data, so it is not kept forever. Creating a plan also
 * sweeps old rows, but a contractor who uploads once and never returns would
 * otherwise leave a file behind; this interval closes that gap. The tick only
 * deletes expired rows and files, so it is safe to repeat and safe to miss.
 */

export const FLOOR_PLAN_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1_000;

let timer: ReturnType<typeof setInterval> | null = null;

async function tickOnce(): Promise<void> {
  try {
    const removed = await pruneFloorPlans();

    if (removed > 0) {
      console.info(
        JSON.stringify({
          scope: "floor-plan",
          event: "scheduler.pruned",
          removed,
          at: new Date().toISOString(),
        }),
      );
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        scope: "floor-plan",
        event: "scheduler.failed",
        at: new Date().toISOString(),
        reason: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

/** Start the one interval. Every call after the first is a no-op. */
export function ensureFloorPlanScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) return;

  timer = setInterval(() => {
    void tickOnce();
  }, FLOOR_PLAN_CLEANUP_INTERVAL_MS);

  (timer as unknown as { unref?: () => void }).unref?.();

  console.info(
    JSON.stringify({
      scope: "floor-plan",
      event: "scheduler.started",
      source,
      intervalMs: FLOOR_PLAN_CLEANUP_INTERVAL_MS,
      at: new Date().toISOString(),
    }),
  );
}

export function stopFloorPlanScheduler(): void {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
}
