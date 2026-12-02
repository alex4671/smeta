import { desc, eq } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import {
  HISTORY_SUGGESTION_LIMIT,
  selectHistorySuggestions,
  type HistorySuggestion,
} from "./history";

/**
 * The signed-in user's most-used lines, for the editor's datalists.
 *
 * The join starts from the owner's estimates, so another user's line can never
 * reach the list. A stored line has no timestamp of its own; the estimate date
 * is the recency signal, and deduplication and ordering live in the pure
 * module beside this file.
 */
export async function listHistorySuggestions(
  userId: string,
  limit = HISTORY_SUGGESTION_LIMIT,
): Promise<HistorySuggestion[]> {
  const rows = await db
    .select({
      name: estimateItem.name,
      unit: estimateItem.unit,
      unitPriceMinor: estimateItem.unitPriceMinor,
      usedAt: estimate.createdAt,
    })
    .from(estimateItem)
    .innerJoin(estimateSection, eq(estimateItem.sectionId, estimateSection.id))
    .innerJoin(estimate, eq(estimateSection.estimateId, estimate.id))
    .where(eq(estimate.userId, userId))
    .orderBy(desc(estimate.createdAt), desc(estimateItem.position));

  return selectHistorySuggestions(rows, limit);
}
