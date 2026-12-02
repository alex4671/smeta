import { and, eq } from "drizzle-orm";

import { db } from "../db/db.server";
import { estimate } from "../db/estimates-schema";
import {
  isPublicEstimateStatusEvent,
  nextEstimateStatus,
  normalizeEstimateStatus,
  type EstimateStatus,
  type EstimateStatusEvent,
  type PublicEstimateStatusEvent,
} from "./status";

/**
 * Persistence for the estimate lifecycle. The policy is pure and lives in
 * `status.ts`; this module owns ownership, the conditional write and the
 * timestamps, so the owner page, a public approval link and a future payment
 * action all move the same row through the same transitions.
 */

export type EstimateStatusMove =
  | { applied: true; status: EstimateStatus; changed: boolean }
  | {
      applied: false;
      reason:
        | "not_found"
        | "invalid_transition"
        | "reason_required"
        | "conflict";
    };

export type EstimateStatusMoveOptions = {
  /** Required for `reject`; ignored for every other event. */
  reason?: string | null;
};

type EstimateSelector = {
  id: string;
  /** Omit for a public action, which is identified by the share token. */
  userId?: string;
};

function selectorConditions(selector: EstimateSelector) {
  const conditions = [eq(estimate.id, selector.id)];

  if (selector.userId !== undefined) {
    conditions.push(eq(estimate.userId, selector.userId));
  }

  return conditions;
}

/**
 * The timestamps an event writes. A repeated view keeps the first open time,
 * and leaving the archive or the rejected phase clears what it meant, so the
 * row never carries a reason that no longer applies.
 */
function patchForEvent(
  event: EstimateStatusEvent,
  next: EstimateStatus,
  reason: string,
  now: Date,
): Partial<typeof estimate.$inferInsert> {
  const patch: Partial<typeof estimate.$inferInsert> = { status: next };

  switch (event) {
    case "send":
      patch.sentAt = now;
      break;
    case "view":
      patch.viewedAt = now;
      break;
    case "approve":
      patch.approvedAt = now;
      break;
    case "complete":
      patch.completedAt = now;
      break;
    case "reject":
      patch.rejectedAt = now;
      patch.rejectionReason = reason;
      break;
    case "archive":
      patch.archivedAt = now;
      break;
    case "unarchive":
      patch.archivedAt = null;
      break;
    case "reopen":
      patch.rejectedAt = null;
      patch.rejectionReason = null;
      break;
    case "start":
      break;
  }

  if (next === "draft") {
    patch.rejectedAt = null;
    patch.rejectionReason = null;
    patch.archivedAt = null;
  }

  return patch;
}

async function applyStatusEvent(
  selector: EstimateSelector,
  event: EstimateStatusEvent,
  options: EstimateStatusMoveOptions,
): Promise<EstimateStatusMove> {
  const conditions = selectorConditions(selector);
  const [row] = await db
    .select({ status: estimate.status, viewedAt: estimate.viewedAt })
    .from(estimate)
    .where(and(...conditions))
    .limit(1);

  if (!row) return { applied: false, reason: "not_found" };

  const current = normalizeEstimateStatus(row.status);
  const outcome = nextEstimateStatus(current, event);

  if (!outcome.applied) return { applied: false, reason: outcome.reason };

  const reason = options.reason?.trim() ?? "";

  if (event === "reject" && reason.length === 0) {
    return { applied: false, reason: "reason_required" };
  }

  const next = outcome.next;

  // Recording a second open is normal: the status is already `viewed`, and
  // the first-open timestamp stays put. No row is written.
  if (event === "view" && next === current && row.viewedAt !== null) {
    return { applied: true, status: current, changed: false };
  }

  const now = new Date();
  const patch = patchForEvent(event, next, reason, now);
  const result = await db
    .update(estimate)
    .set(patch)
    // The guard makes two concurrent moves resolve to one winner instead of
    // letting the later write silently overwrite the earlier phase.
    .where(and(...conditions, eq(estimate.status, row.status)))
    .run();

  if (result.changes === 0) return { applied: false, reason: "conflict" };

  return { applied: true, status: next, changed: next !== current };
}

/**
 * Move one estimate the user owns. A foreign or missing id is the same
 * `not_found`, so a caller turns both into a 404.
 */
export async function moveEstimateStatus(
  userId: string,
  estimateId: string,
  event: EstimateStatusEvent,
  options: EstimateStatusMoveOptions = {},
): Promise<EstimateStatusMove> {
  return applyStatusEvent({ id: estimateId, userId }, event, options);
}

/**
 * The small server API public actions use. It is identified by the estimate
 * behind a share token rather than by a user, and it accepts only the events
 * a customer may trigger: open, approve and reject. Sending, starting and
 * archiving stay with the owner.
 */
export async function applyPublicEstimateStatus(
  estimateId: string,
  event: PublicEstimateStatusEvent,
  options: EstimateStatusMoveOptions = {},
): Promise<EstimateStatusMove> {
  if (!isPublicEstimateStatusEvent(event)) {
    return { applied: false, reason: "invalid_transition" };
  }

  return applyStatusEvent({ id: estimateId }, event, options);
}
