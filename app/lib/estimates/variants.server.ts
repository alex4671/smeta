import { and, eq, notInArray } from "drizzle-orm";

import { db } from "../db/db.server";
import { estimate } from "../db/estimates-schema";
import { normalizeEstimateStatus, type EstimateStatus } from "./status";
import { readBudgetVariant, type BudgetVariant } from "./variants";

/**
 * Switching the offer is one conditional write on the estimate. The lines are
 * not copied or rewritten: the active variant selects which material and free
 * lines take part on the next read, and every total is derived again.
 *
 * Once the customer has approved the document the sum is part of the evidence.
 * The variant is then frozen: changing it would silently replace what was
 * approved, so the write is refused and the owner has to send a new version
 * instead. The lock is part of the SQL guard, so a switch racing an approval
 * cannot slip in between the read and the write.
 */

const LOCKED_STATUSES: readonly EstimateStatus[] = [
  "approved",
  "in_progress",
  "completed",
];

export type SetEstimateVariantResult =
  | { ok: true; variant: BudgetVariant; changed: boolean }
  | { ok: false; reason: "not_found" | "locked" };

type VariantSelector = { id: string; userId?: string };

function selectorConditions(selector: VariantSelector) {
  const conditions = [eq(estimate.id, selector.id)];

  if (selector.userId !== undefined) {
    conditions.push(eq(estimate.userId, selector.userId));
  }

  return conditions;
}

async function applyVariant(
  selector: VariantSelector,
  variant: BudgetVariant,
): Promise<SetEstimateVariantResult> {
  const [row] = await db
    .select({
      status: estimate.status,
      activeVariant: estimate.activeVariant,
    })
    .from(estimate)
    .where(and(...selectorConditions(selector)))
    .limit(1);

  if (!row) return { ok: false, reason: "not_found" };

  if (LOCKED_STATUSES.includes(normalizeEstimateStatus(row.status))) {
    return { ok: false, reason: "locked" };
  }

  if (readBudgetVariant(row.activeVariant) === variant) {
    return { ok: true, variant, changed: false };
  }

  const result = await db
    .update(estimate)
    .set({ activeVariant: variant, updatedAt: new Date() })
    .where(
      and(
        ...selectorConditions(selector),
        notInArray(estimate.status, [...LOCKED_STATUSES]),
      ),
    )
    .run();

  if (result.changes === 0) {
    // The row may have become approved, or vanished, between the read and the
    // write. Both answer like a missing row for the owner; the route names the
    // lock only when it can see the phase.
    const [current] = await db
      .select({ status: estimate.status })
      .from(estimate)
      .where(and(...selectorConditions(selector)))
      .limit(1);

    if (!current) return { ok: false, reason: "not_found" };

    return { ok: false, reason: "locked" };
  }

  return { ok: true, variant, changed: true };
}

/** Owner switch: a foreign or missing estimate is the same not-found. */
export async function setEstimateVariant(
  userId: string,
  estimateId: string,
  variant: BudgetVariant,
): Promise<SetEstimateVariantResult> {
  return applyVariant({ id: estimateId, userId }, variant);
}

/**
 * Customer switch behind a share token. The route has already resolved the
 * token and the owner, so the estimate id is the credential's scope.
 */
export async function setPublicEstimateVariant(
  estimateId: string,
  variant: BudgetVariant,
): Promise<SetEstimateVariantResult> {
  return applyVariant({ id: estimateId }, variant);
}
