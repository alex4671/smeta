import { and, desc, eq } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { normalizeEstimateStatus, type EstimateStatus } from "./status";
import { estimateTotalSql } from "./total-sql";

/**
 * The per-estimate totals of one owner, one row per estimate. The client and
 * object cards group this read instead of loading sections and lines, so a
 * card total is the same number the list and the editor show.
 */
export type EstimateTotalRow = {
  id: string;
  title: string;
  number: string | null;
  clientId: string | null;
  objectId: string | null;
  clientName: string | null;
  objectName: string | null;
  status: EstimateStatus;
  createdAt: Date;
  totalMinor: number;
};

function safeAggregate(value: unknown): number {
  const amount = Number(value ?? 0);

  if (!Number.isSafeInteger(amount)) {
    throw new Error("Estimate total is outside the safe integer range.");
  }

  return amount;
}

export async function listEstimateTotals(
  userId: string,
): Promise<EstimateTotalRow[]> {
  const rows = await db
    .select({
      id: estimate.id,
      title: estimate.title,
      number: estimate.number,
      clientId: estimate.clientId,
      objectId: estimate.objectId,
      clientName: estimate.clientName,
      objectName: estimate.objectName,
      status: estimate.status,
      createdAt: estimate.createdAt,
      totalMinor: estimateTotalSql,
    })
    .from(estimate)
    .leftJoin(estimateSection, eq(estimateSection.estimateId, estimate.id))
    .leftJoin(estimateItem, eq(estimateItem.sectionId, estimateSection.id))
    .where(eq(estimate.userId, userId))
    .groupBy(estimate.id)
    .orderBy(desc(estimate.createdAt), desc(estimate.id));

  return rows.map((row) => ({
    ...row,
    status: normalizeEstimateStatus(row.status),
    totalMinor: safeAggregate(row.totalMinor),
  }));
}

/** One estimate total with the same SQL formula the list and cards use. */
export async function findEstimateTotal(
  userId: string,
  estimateId: string,
): Promise<number | null> {
  const [row] = await db
    .select({ totalMinor: estimateTotalSql })
    .from(estimate)
    .leftJoin(estimateSection, eq(estimateSection.estimateId, estimate.id))
    .leftJoin(estimateItem, eq(estimateItem.sectionId, estimateSection.id))
    .where(and(eq(estimate.userId, userId), eq(estimate.id, estimateId)))
    .groupBy(estimate.id)
    .limit(1);

  return row ? safeAggregate(row.totalMinor) : null;
}
