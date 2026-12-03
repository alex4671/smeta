import { runScheduleReminderTick } from "./schedule.server";

/**
 * The in-process clock for work-schedule reminders.
 *
 * A reminder is due on one calendar day, so an hourly tick is enough: the
 * first pass writes the event, later passes hit the outbox's uniqueness and
 * write nothing. The tick is safe to repeat and safe to miss; the next pass
 * catches the same day.
 */

export const SCHEDULE_REMINDER_INTERVAL_MS = 60 * 60 * 1_000;

let timer: ReturnType<typeof setInterval> | null = null;

async function tickOnce(): Promise<void> {
  try {
    const result = await runScheduleReminderTick();

    if (result.created > 0 || result.failed > 0) {
      console.info(
        JSON.stringify({
          scope: "schedule",
          event: "reminders.tick",
          ...result,
          at: new Date().toISOString(),
        }),
      );
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        scope: "schedule",
        event: "reminders.failed",
        at: new Date().toISOString(),
        reason: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

/** Start the one interval. Every call after the first is a no-op. */
export function ensureScheduleReminderScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) return;

  timer = setInterval(() => {
    void tickOnce();
  }, SCHEDULE_REMINDER_INTERVAL_MS);

  (timer as unknown as { unref?: () => void }).unref?.();

  console.info(
    JSON.stringify({
      scope: "schedule",
      event: "reminders.started",
      source,
      intervalMs: SCHEDULE_REMINDER_INTERVAL_MS,
      at: new Date().toISOString(),
    }),
  );
}

/** Stop the interval. Used by tests and process shutdown. */
export function stopScheduleReminderScheduler(): void {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
}
