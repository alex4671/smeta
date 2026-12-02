import { eq } from "drizzle-orm";

import { subscription } from "../db/billing-schema";
import { db } from "../db/db.server";
import { transitionLog } from "../state-machine";
import { billingConfig } from "./config.server";

/**
 * Entitlement: the one question "does this user have Pro now?".
 *
 * The answer is a named phase, derived from the subscription's stored signal
 * and the clock, never from client state:
 *
 * | phase | stored signal | access |
 * | --- | --- | --- |
 * | active | active, clock before the period end | yes |
 * | grace | active and not cancelling, period just ended | yes, for the grace |
 * | dunning | past_due, clock inside the dunning window | yes |
 * | test_denied | test-mode payment while the switch is off | no |
 * | denied | anything else | no |
 *
 * The grace exists so a renewal tick that runs minutes late does not lock the
 * payer out. A subscription that is already cancelling gets no grace: no
 * renewal is coming, so there is nothing to wait for. A past-due row is
 * entitled through the configured dunning window, which is the same clock
 * Dunning uses to schedule retries and settlement uses to suspend.
 *
 * Owned by this module; gated loaders, the billing page and the account page
 * read this phase instead of re-deriving access from columns.
 */

export type EntitlementSubscription = {
  status: string;
  isTest: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date | null;
};

export type EntitlementPolicy = {
  /** The demo switch: a test charge buys access only when this is on. */
  allowTestPayments: boolean;
  dunningDays: number;
  /** How long a late tick may keep an active period open, in milliseconds. */
  graceMs: number;
};

/**
 * Why access is granted or refused, with the instant it ends where one exists.
 * A denied phase carries no end date: the moment has already passed.
 */
export type EntitlementPhase =
  | { kind: "active"; endsAt: Date }
  | { kind: "grace"; endsAt: Date }
  | { kind: "dunning"; endsAt: Date }
  | { kind: "test_denied"; endsAt: Date | null }
  | { kind: "denied"; endsAt: Date | null };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Derive the Entitlement phase. The order is the policy: a test payment is
 * refused before any period is considered, a missing period end grants
 * nothing, and only an active or past-due status can grant access at all.
 */
export function entitlementPhase(
  row: EntitlementSubscription | null,
  now: Date,
  { allowTestPayments, dunningDays, graceMs }: EntitlementPolicy,
): EntitlementPhase {
  if (!row) return { kind: "denied", endsAt: null };

  const end = row.currentPeriodEnd;
  const endMs = end?.getTime() ?? null;

  if (row.isTest && !allowTestPayments) {
    return { kind: "test_denied", endsAt: end };
  }

  if (endMs === null || end === null) return { kind: "denied", endsAt: null };

  if (row.status === "active") {
    if (now.getTime() < endMs) {
      return { kind: "active", endsAt: end };
    }

    // A cancelling subscription gets no grace: nothing is going to renew it,
    // so there is no late tick to wait for.
    if (!row.cancelAtPeriodEnd) {
      const graceEnd = new Date(endMs + graceMs);

      if (now.getTime() < graceEnd.getTime()) {
        return { kind: "grace", endsAt: graceEnd };
      }
    }

    return { kind: "denied", endsAt: null };
  }

  if (row.status === "past_due") {
    const windowEnd = new Date(endMs + dunningDays * DAY_MS);

    if (now.getTime() < windowEnd.getTime()) {
      return { kind: "dunning", endsAt: windowEnd };
    }
  }

  return { kind: "denied", endsAt: null };
}

/** The only rule that turns a phase into an answer. */
export function entitlementGrantsAccess(phase: EntitlementPhase): boolean {
  return (
    phase.kind === "active" ||
    phase.kind === "grace" ||
    phase.kind === "dunning"
  );
}

/**
 * The legacy boolean entry point, kept because callers and tests still ask
 * "does this row grant access?". It delegates to the phase, so there is one
 * authority: changing the grace, dunning window or test switch changes both.
 */
export function subscriptionGrantsAccess(
  row: EntitlementSubscription | null,
  now: Date,
  policy: EntitlementPolicy,
): boolean {
  return entitlementGrantsAccess(entitlementPhase(row, now, policy));
}

/**
 * One structured decision line per read that a gate or a page renders from.
 * It carries names only: never card data, a payment method id or a secret.
 */
export function logEntitlementDecision(
  from: string,
  phase: EntitlementPhase,
): void {
  transitionLog({
    machine: "entitlement",
    from,
    event: "entitlement_checked",
    to: phase.kind,
    outcome: entitlementGrantsAccess(phase) ? "applied" : "rejected",
  });
}

function policyFromConfig(): EntitlementPolicy {
  const config = billingConfig();

  return {
    allowTestPayments: config.allowTestPayments,
    dunningDays: config.dunningDays,
    graceMs: config.entitlementGraceMinutes * 60_000,
  };
}

export async function hasProAccess(
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const [row] = await db
    .select({
      status: subscription.status,
      isTest: subscription.isTest,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      currentPeriodEnd: subscription.currentPeriodEnd,
    })
    .from(subscription)
    .where(eq(subscription.userId, userId))
    .limit(1);

  const phase = entitlementPhase(row ?? null, now, policyFromConfig());

  logEntitlementDecision(row?.status ?? "none", phase);

  return entitlementGrantsAccess(phase);
}
