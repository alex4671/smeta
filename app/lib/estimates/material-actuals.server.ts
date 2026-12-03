/**
 * Persistence and ownership for material facts. Every write is scoped to the
 * owner, so a foreign estimate and a missing one are the same 404. A fact may
 * point at a material line or at the estimate as a whole; a line that is not a
 * material of this estimate is refused rather than silently accepted.
 *
 * Actuals are deliberately separate from the estimate line: recording what was
 * spent never rewrites the planned cost the customer-facing document and the
 * margin baseline were built on.
 */
import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateMaterialActual,
  estimateSection,
} from "../db/estimates-schema";
import type { MaterialActualInput } from "./margin";

export type MaterialActualRow = typeof estimateMaterialActual.$inferSelect;

export async function listMaterialActuals(
  userId: string,
  estimateId: string,
): Promise<MaterialActualRow[]> {
  return db
    .select()
    .from(estimateMaterialActual)
    .where(
      and(
        eq(estimateMaterialActual.userId, userId),
        eq(estimateMaterialActual.estimateId, estimateId),
      ),
    )
    .orderBy(
      desc(estimateMaterialActual.spentAt),
      desc(estimateMaterialActual.createdAt),
    );
}

export type AddMaterialActualResult =
  | { ok: true; id: string }
  | { ok: false; reason: "not_found" | "not_material" };

/**
 * Insert one fact. The ownership check, the line check and the insert run in
 * one transaction, so a line of another estimate cannot slip in between them.
 */
export async function addMaterialActual(
  userId: string,
  estimateId: string,
  input: MaterialActualInput,
): Promise<AddMaterialActualResult> {
  let outcome: AddMaterialActualResult = {
    ok: false,
    reason: "not_found",
  };

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    if (input.itemId !== null) {
      const [line] = tx
        .select({ id: estimateItem.id, kind: estimateItem.kind })
        .from(estimateItem)
        .innerJoin(
          estimateSection,
          eq(estimateItem.sectionId, estimateSection.id),
        )
        .where(
          and(
            eq(estimateItem.id, input.itemId),
            eq(estimateSection.estimateId, estimateId),
          ),
        )
        .limit(1)
        .all();

      if (!line) return;
      if (line.kind !== "material") {
        outcome = { ok: false, reason: "not_material" };
        return;
      }
    }

    const id = randomUUID();

    tx.insert(estimateMaterialActual)
      .values({
        id,
        userId,
        estimateId,
        itemId: input.itemId,
        amountMinor: input.amountMinor,
        spentAt: input.spentAt,
        supplier: input.supplier,
        comment: input.comment,
      })
      .run();

    outcome = { ok: true, id };
  });

  return outcome;
}

/** Delete one fact of an owned estimate; another user's row is untouched. */
export async function deleteMaterialActual(
  userId: string,
  estimateId: string,
  actualId: string,
): Promise<boolean> {
  let deleted = false;

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    const result = tx
      .delete(estimateMaterialActual)
      .where(
        and(
          eq(estimateMaterialActual.id, actualId),
          eq(estimateMaterialActual.estimateId, estimateId),
          eq(estimateMaterialActual.userId, userId),
        ),
      )
      .run();

    deleted = result.changes > 0;
  });

  return deleted;
}
