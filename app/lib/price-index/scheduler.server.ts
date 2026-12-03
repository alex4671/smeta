import { rebuildPriceIndex } from "./rebuild.server";

/**
 * The in-process price index clock, modelled on the billing and import clocks.
 *
 * A rebuild scans the price catalogue and replaces the aggregate; it never
 * touches an estimate and is safe to repeat. Production starts it from the
 * server build's `boot` hook, and the public pages also rebuild lazily when
 * the aggregate is stale, so a fresh deploy does not serve an empty index
 * until the first interval elapses.
 */

export const PRICE_INDEX_TICK_INTERVAL_MS = 6 * 60 * 60 * 1_000;

/** Two missed intervals is late enough for the health probe to report it. */
const STALE_TICKS = 2;

let timer: ReturnType<typeof setInterval> | null = null;
let startedAt: Date | null = null;
let lastTickAt: Date | null = null;
let lastTickFailedAt: Date | null = null;

export type PriceIndexSchedulerStatus = {
  running: boolean;
  intervalMs: number;
  /** When the interval started, ISO, or null when stopped. */
  startedAt: string | null;
  /** When the most recent successful rebuild finished. */
  lastTickAt: string | null;
  lastTickFailedAt: string | null;
  /** No successful tick for longer than two intervals. */
  stale: boolean;
};

export function priceIndexSchedulerStatus(
  now: Date = new Date(),
): PriceIndexSchedulerStatus {
  const reference = lastTickAt ?? startedAt;
  const staleAfterMs = PRICE_INDEX_TICK_INTERVAL_MS * STALE_TICKS;
  const stale =
    reference !== null && now.getTime() - reference.getTime() > staleAfterMs;

  return {
    running: timer !== null,
    intervalMs: PRICE_INDEX_TICK_INTERVAL_MS,
    startedAt: startedAt?.toISOString() ?? null,
    lastTickAt: lastTickAt?.toISOString() ?? null,
    lastTickFailedAt: lastTickFailedAt?.toISOString() ?? null,
    stale,
  };
}

async function tickOnce(): Promise<void> {
  try {
    const result = await rebuildPriceIndex();

    lastTickAt = new Date();

    if (result.observationCount === 0) {
      console.info(
        JSON.stringify({
          scope: "price-index",
          event: "scheduler.tick.empty",
          at: new Date().toISOString(),
        }),
      );
    }
  } catch (error) {
    lastTickFailedAt = new Date();

    console.error(
      JSON.stringify({
        scope: "price-index",
        event: "scheduler.tick.failed",
        at: new Date().toISOString(),
        reason: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

/** Start the one interval. Every call after the first is a no-op. */
export function ensurePriceIndexScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) return;

  startedAt = new Date();
  lastTickAt = null;
  lastTickFailedAt = null;

  timer = setInterval(() => {
    void tickOnce();
  }, PRICE_INDEX_TICK_INTERVAL_MS);

  (timer as unknown as { unref?: () => void }).unref?.();

  console.info(
    JSON.stringify({
      scope: "price-index",
      event: "scheduler.started",
      source,
      intervalMs: PRICE_INDEX_TICK_INTERVAL_MS,
      at: new Date().toISOString(),
    }),
  );
}

/** Stop the interval. Used by tests and shutdown. */
export function stopPriceIndexScheduler(): void {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
  startedAt = null;
  lastTickAt = null;
  lastTickFailedAt = null;
}
