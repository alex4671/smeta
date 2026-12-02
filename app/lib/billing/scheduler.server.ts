import { and, asc, eq, isNotNull, lte, sql } from "drizzle-orm";

import { payment, subscription } from "../db/billing-schema";
import { db } from "../db/db.server";
import { mapWithConcurrency } from "../utils/concurrency";
import { transitionLog } from "../state-machine";
import { applyProviderPayment } from "./activation.server";
import { sendUpcomingChargeNotices } from "./billing-emails.server";
import { billingLog } from "./billing-log.server";
import { billingConfig } from "./config.server";
import { GatewayError, getPayment } from "./gateway.server";
import { retryPendingRefunds } from "./refunds.server";
import { runRenewalTick, type RenewalTickResult } from "./renewals.server";
import { settleSubscriptions } from "./subscription.server";

/**
 * The in-process billing clock.
 *
 * One interval per process. Production starts it from the server build's
 * `boot` hook before the first request; the authenticated layout keeps a lazy
 * start so `react-router dev` also ticks. Each pass sweeps pending payments
 * (which is what grants access when the browser never came back) and then
 * charges due renewals unless BILLING_RENEWALS_ENABLED=false. The sweep runs
 * whether or not renewals are enabled; when the shop is unconfigured the tick
 * is a logged no-op so the app stays bootable.
 */

/** A payment is not swept until the provider has had a moment to confirm it. */
export const SWEEP_GRACE_MS = 60_000;

const MINUTE_MS = 60_000;

/** A bounded pass keeps one slow provider from stalling the tick forever. */
export const SWEEP_BATCH_SIZE = 25;

/** Four provider reads in flight, inside the provider's rate budget. */
const SWEEP_CONCURRENCY = 4;

export type SweepResult = {
  scanned: number;
  activated: number;
  pending: number;
  failed: number;
  skipped: number;
};

export type BillingTickResult =
  | { ran: false; reason: "unconfigured" }
  | {
      ran: true;
      sweep: SweepResult;
      /** Null when BILLING_RENEWALS_ENABLED is off. */
      renewals: RenewalTickResult | null;
    };

function emptySweep(): SweepResult {
  return { scanned: 0, activated: 0, pending: 0, failed: 0, skipped: 0 };
}

/**
 * Re-fetch every pending payment that already has a provider identifier and
 * apply the provider's record. This is the path that activates a subscription
 * when the tab was closed: no browser, no return URL, just the provider's own
 * copy of the payment.
 */
export async function sweepPendingPayments(
  now: Date = new Date(),
): Promise<SweepResult> {
  const config = billingConfig();
  const result = emptySweep();

  if (!config.shopId || !config.secretKey) {
    billingLog("sweep.skipped", { reason: "not_configured" });

    return result;
  }

  const cutoff = new Date(now.getTime() - SWEEP_GRACE_MS);

  const rows = await db
    .select({
      id: payment.id,
      providerPaymentId: payment.providerPaymentId,
    })
    .from(payment)
    .where(
      and(
        eq(payment.status, "pending"),
        isNotNull(payment.providerPaymentId),
        lte(payment.updatedAt, cutoff),
      ),
    )
    .orderBy(asc(payment.updatedAt))
    .limit(SWEEP_BATCH_SIZE);

  // Each pending payment is independent and activation owns its own row
  // update, so a few provider reads may overlap; the limit keeps the provider
  // inside its rate budget.
  await mapWithConcurrency(rows, SWEEP_CONCURRENCY, async (row) => {
    if (!row.providerPaymentId) return;

    result.scanned += 1;

    try {
      const providerPayment = await getPayment(row.providerPaymentId);
      const outcome = await applyProviderPayment(row.id, providerPayment);

      if (outcome.status === "active") result.activated += 1;
      else if (outcome.status === "pending") result.pending += 1;
      else result.failed += 1;
    } catch (error) {
      // One unreachable or rejected payment must not stop the others. The row
      // stays pending, so a later pass tries again.
      result.skipped += 1;

      billingLog("sweep.failed", {
        paymentId: row.id,
        kind: error instanceof GatewayError ? error.kind : "unknown",
      });
    }
  });

  if (result.scanned > 0) billingLog("sweep.completed", { ...result });

  return result;
}

/**
 * One pass of the billing clock: settle clock-driven states, finish pending
 * payments, retry pending refunds, then charge renewals. Renewals come last
 * and only when the second switch is on, so checkout and notifications can
 * ship (and be trusted) before repeat charges are.
 */
export async function runBillingTick(
  now: Date = new Date(),
): Promise<BillingTickResult> {
  const config = billingConfig();

  if (!config.shopId || !config.secretKey) {
    billingLog("scheduler.unconfigured", {});

    return { ran: false, reason: "unconfigured" };
  }

  await settleSubscriptions(now);

  const sweep = await sweepPendingPayments(now);

  // Refunds go before renewals: finishing money we already owe the payer is
  // never the thing to postpone. Bounded and logged inside, and a failure here
  // must not stop the rest of the tick.
  try {
    await retryPendingRefunds(now);
  } catch (error) {
    billingLog("refund.failed", {
      reason: "batch",
      kind: error instanceof Error ? error.name : "unknown",
    });
  }

  // The pre-charge notice goes before renewals, never after: a subscription
  // whose period is due is excluded from the notice selection, so a payer is
  // warned only while there is still time to act. It runs independently of
  // the renewals switch, because the warning is worth sending either way.
  try {
    await sendUpcomingChargeNotices(now);
  } catch (error) {
    billingLog("mail.failed", {
      eventType: "mail.upcoming-charge",
      kind: error instanceof Error ? error.name : "unknown",
    });
  }

  const renewals = config.renewalsEnabled ? await runRenewalTick(now) : null;

  // The alert signal: renewable rows the tick should already have charged. A
  // count above zero means the scheduler is behind or failing, which a
  // heartbeat alone cannot show while the ticks keep coming.
  if (config.renewalsEnabled) {
    const overdue = await countOverdueRenewals(
      now,
      config.entitlementGraceMinutes * MINUTE_MS,
    );

    if (overdue > 0) {
      billingLog("scheduler.overdue", {
        count: overdue,
        graceMinutes: config.entitlementGraceMinutes,
      });
    }
  }

  return { ran: true, sweep, renewals };
}

/**
 * Count the subscriptions the renewal tick should already have charged: still
 * active, renewable, with a stored method, and past their period end plus the
 * same grace the entitlement rule allows. Past-due rows are excluded on
 * purpose: dunning owns those, and the window is the time to recover them in.
 */
export async function countOverdueRenewals(
  now: Date = new Date(),
  graceMs: number = 0,
): Promise<number> {
  const cutoff = new Date(now.getTime() - graceMs);
  const testIsReal = billingConfig().allowTestPayments;

  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(subscription)
    .where(
      and(
        eq(subscription.status, "active"),
        ...(testIsReal ? [] : [eq(subscription.isTest, false)]),
        eq(subscription.cancelAtPeriodEnd, false),
        isNotNull(subscription.paymentMethodId),
        lte(subscription.currentPeriodEnd, cutoff),
      ),
    );

  return row?.count ?? 0;
}

/** Two missed intervals is late enough to be worth an external alert. */
const STALE_TICKS = 2;

let timer: ReturnType<typeof setInterval> | null = null;
let startedAt: Date | null = null;
let intervalMs: number | null = null;
let lastTickAt: Date | null = null;
let lastTickFailedAt: Date | null = null;
let shutdownHooksInstalled = false;

/**
 * The phases of the in-process clock.
 *
 * | phase | stored signal |
 * | --- | --- |
 * | stopped | no start time; the interval is not running |
 * | fresh | ticking, and the last attempt did not throw |
 * | failing | the last tick threw after the last successful one |
 * | stale | no tick for longer than two intervals |
 *
 * Precedence is `stopped > stale > failing > fresh`: a clock that has not
 * ticked for two intervals is stale even if its last attempt also threw, and
 * `failing` is reserved for "we are still ticking but the last tick threw".
 */
export type SchedulerPhase = "stopped" | "fresh" | "stale" | "failing";

export type SchedulerHeartbeat = {
  startedAt: Date | null;
  intervalMs: number | null;
  lastTickAt: Date | null;
  lastTickFailedAt: Date | null;
};

/**
 * The pure heartbeat policy. Staleness is measured from the later of the start
 * and the last successful tick, so a fresh process is not stale before its
 * first interval; the boundary is strict, so exactly two intervals is still
 * fresh.
 */
export function schedulerPhase(
  now: Date,
  state: SchedulerHeartbeat,
): SchedulerPhase {
  if (state.startedAt === null) return "stopped";

  const reference = state.lastTickAt ?? state.startedAt;
  const staleAfterMs = (state.intervalMs ?? 0) * STALE_TICKS;

  if (staleAfterMs > 0 && now.getTime() - reference.getTime() > staleAfterMs) {
    return "stale";
  }

  if (
    state.lastTickFailedAt !== null &&
    (state.lastTickAt === null ||
      state.lastTickFailedAt.getTime() > state.lastTickAt.getTime())
  ) {
    return "failing";
  }

  return "fresh";
}

function schedulerHeartbeat(): SchedulerHeartbeat {
  return { startedAt, intervalMs, lastTickAt, lastTickFailedAt };
}

export type BillingSchedulerStatus = {
  running: boolean;
  intervalMs: number | null;
  startedAt: string | null;
  /** When the most recent successful tick finished. */
  lastTickAt: string | null;
  /** When the most recent tick threw. */
  lastTickFailedAt: string | null;
  /** True when no tick has finished for longer than two intervals. */
  stale: boolean;
  /** The same fact, named: stopped / fresh / stale / failing. */
  phase: SchedulerPhase;
};

/**
 * The heartbeat the health probe exposes. `stale` is kept as its own field for
 * existing dashboards, but it is derived from the phase so the two can never
 * disagree.
 */
export function billingSchedulerStatus(
  now: Date = new Date(),
): BillingSchedulerStatus {
  const phase = schedulerPhase(now, schedulerHeartbeat());

  return {
    running: startedAt !== null,
    intervalMs,
    startedAt: startedAt?.toISOString() ?? null,
    lastTickAt: lastTickAt?.toISOString() ?? null,
    lastTickFailedAt: lastTickFailedAt?.toISOString() ?? null,
    stale: phase === "stale",
    phase,
  };
}

async function tickOnce(): Promise<void> {
  const before = schedulerPhase(new Date(), schedulerHeartbeat());

  try {
    await runBillingTick();
    lastTickAt = new Date();
    transitionLog({
      machine: "scheduler",
      from: before,
      event: "tick_succeeded",
      to: schedulerPhase(new Date(), schedulerHeartbeat()),
      outcome: "applied",
    });
  } catch (error) {
    lastTickFailedAt = new Date();

    const reason = error instanceof Error ? error.name : "unknown";

    billingLog("scheduler.tick.failed", { reason });
    transitionLog({
      machine: "scheduler",
      from: before,
      event: "tick_failed",
      to: schedulerPhase(new Date(), schedulerHeartbeat()),
      outcome: "rejected",
      reason,
    });
  }
}

/**
 * Stop the interval while the process exits, so a tick cannot start a charge
 * halfway through shutdown. Re-raising the signal keeps Node's default
 * termination when nothing else listens (srvx and Vite install their own
 * handlers): registering a listener alone would otherwise suppress that
 * default and leave the process running.
 */
function installShutdownHooks(): void {
  if (shutdownHooksInstalled) return;

  shutdownHooksInstalled = true;

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      stopBillingScheduler();

      if (process.listenerCount(signal) === 0) {
        process.kill(process.pid, signal);
      }
    });
  }
}

/**
 * Start the one in-process interval. Safe to call at boot and on every
 * authenticated request: the timer latch makes every call after the first a
 * no-op.
 */
export function ensureBillingScheduler(
  source: "boot" | "request" = "request",
): void {
  if (timer !== null) {
    const phase = schedulerPhase(new Date(), schedulerHeartbeat());

    transitionLog({
      machine: "scheduler",
      from: phase,
      event: "started",
      to: phase,
      outcome: "rejected",
      reason: "already_running",
    });

    return;
  }

  const config = billingConfig();

  startedAt = new Date();
  intervalMs = config.renewalIntervalMs;
  lastTickAt = null;
  lastTickFailedAt = null;

  installShutdownHooks();

  timer = setInterval(() => {
    void tickOnce();
  }, intervalMs);

  (timer as unknown as { unref?: () => void }).unref?.();

  billingLog("scheduler.started", {
    source,
    intervalMs: config.renewalIntervalMs,
  });
  transitionLog({
    machine: "scheduler",
    from: "stopped",
    event: "started",
    to: "fresh",
    outcome: "applied",
  });
}

/** Stop the interval. Used by the shutdown hooks and by tests. */
export function stopBillingScheduler(): void {
  if (timer === null) {
    transitionLog({
      machine: "scheduler",
      from: "stopped",
      event: "stopped",
      to: "stopped",
      outcome: "rejected",
      reason: "already_stopped",
    });

    return;
  }

  const before = schedulerPhase(new Date(), schedulerHeartbeat());

  clearInterval(timer);

  timer = null;
  startedAt = null;
  intervalMs = null;

  billingLog("scheduler.stopped", {});
  transitionLog({
    machine: "scheduler",
    from: before,
    event: "stopped",
    to: "stopped",
    outcome: "applied",
  });
}
