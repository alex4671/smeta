import { count, eq } from "drizzle-orm";

import { hasProAccess } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import { estimate } from "../db/estimates-schema";

/**
 * How many estimates a free account may create in total. Pro has no limit.
 * The rule lives on the server and is reused by every creation path, so a
 * later template action asks the same question instead of copying a number.
 */
export const FREE_ESTIMATE_LIMIT = 3;

export type EstimateAccess = {
  pro: boolean;
  limit: number | null;
  used: number;
  canCreate: boolean;
};

/** The user's own estimates, regardless of plan. */
export async function countUserEstimates(userId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(estimate)
    .where(eq(estimate.userId, userId));

  return row?.value ?? 0;
}

/**
 * The one answer the list, the editor and a template action read: may this
 * account create another estimate now? Pro bypasses the count; a downgraded
 * account with more than three existing estimates keeps them but cannot add.
 */
export async function estimateAccess(
  userId: string,
  now: Date = new Date(),
): Promise<EstimateAccess> {
  const [pro, used] = await Promise.all([
    hasProAccess(userId, now),
    countUserEstimates(userId),
  ]);

  if (pro) {
    return { pro: true, limit: null, used, canCreate: true };
  }

  return {
    pro: false,
    limit: FREE_ESTIMATE_LIMIT,
    used,
    canCreate: used < FREE_ESTIMATE_LIMIT,
  };
}

/** The refusal a creation path turns into the paywall, not into a bare 500. */
export class EstimateLimitError extends Error {
  readonly access: EstimateAccess;

  constructor(access: EstimateAccess) {
    super("Free estimate limit reached.");
    this.name = "EstimateLimitError";
    this.access = access;
  }
}

/**
 * Throws before a row is written when a free account is at the limit. The
 * caller maps the error to a 402 panel; no caller may create first and check
 * afterwards.
 */
export async function assertEstimateCreationAllowed(
  userId: string,
  now: Date = new Date(),
): Promise<EstimateAccess> {
  const access = await estimateAccess(userId, now);

  if (!access.canCreate) throw new EstimateLimitError(access);

  return access;
}
