import { randomUUID } from "node:crypto";

import { and, eq, gt, isNotNull, isNull, ne } from "drizzle-orm";

import { db } from "../db/db.server";
import { contractorProfile } from "../db/estimates-schema";
import { priceIndexAggregate, priceIndexState } from "../db/price-index-schema";
import { priceItem } from "../db/price-list-schema";
import {
  aggregatePriceObservations,
  isPriceIndexPublished,
  type PriceObservation,
} from "./aggregate";
import { isRegionCode } from "./regions";

/**
 * Rebuild the public regional price index from the price catalogue.
 *
 * The only inputs are a price item's category, unit, client-facing price and
 * the owner's region. Cost, the owner, the item name, the estimate and every
 * client field are never read here, so they cannot leak into an aggregate.
 * Items without a region are excluded: publishing is an explicit opt-in and a
 * missing region means "do not aggregate me".
 *
 * The rebuild is a whole replacement inside one transaction: the aggregate is
 * derived, never edited, so a half-written index is not a reachable state.
 */

/** A public request may reuse the aggregate for an hour; the scheduler is slower. */
export const PRICE_INDEX_FRESH_MS = 60 * 60 * 1_000;

export type PriceIndexRebuildResult = {
  observationCount: number;
  groupCount: number;
  publishedGroupCount: number;
  rebuiltAt: Date;
};

export function isPriceIndexFresh(
  lastRebuiltAt: Date | null | undefined,
  now: Date,
  freshMs: number = PRICE_INDEX_FRESH_MS,
): boolean {
  if (!lastRebuiltAt) return false;

  return now.getTime() - lastRebuiltAt.getTime() < freshMs;
}

function log(event: string, fields: Record<string, unknown>): void {
  console.info(
    JSON.stringify({
      scope: "price-index",
      event,
      at: new Date().toISOString(),
      ...fields,
    }),
  );
}

export async function getPriceIndexState() {
  const [row] = await db.select().from(priceIndexState).limit(1);

  return row ?? null;
}

/**
 * Read the observations that may contribute. Joined to the profile so an item
 * whose owner has not chosen a region is not even a candidate; a stale or
 * unknown region code in the database is dropped here as well.
 */
async function readObservations(): Promise<PriceObservation[]> {
  const rows = await db
    .select({
      region: contractorProfile.region,
      category: priceItem.category,
      unit: priceItem.unit,
      priceMinor: priceItem.priceMinor,
      ownerId: priceItem.userId,
    })
    .from(priceItem)
    .innerJoin(
      contractorProfile,
      eq(contractorProfile.userId, priceItem.userId),
    )
    .where(
      and(
        isNull(priceItem.archivedAt),
        isNotNull(contractorProfile.region),
        gt(priceItem.priceMinor, 0),
        ne(priceItem.category, ""),
        ne(priceItem.unit, ""),
      ),
    );

  return rows.flatMap((row) =>
    isRegionCode(row.region)
      ? [
          {
            region: row.region!,
            category: row.category,
            unit: row.unit,
            priceMinor: row.priceMinor,
            ownerId: row.ownerId,
          },
        ]
      : [],
  );
}

export async function rebuildPriceIndex(
  now: Date = new Date(),
): Promise<PriceIndexRebuildResult> {
  const observations = await readObservations();
  const groups = aggregatePriceObservations(observations);
  const publishedGroupCount = groups.filter(isPriceIndexPublished).length;

  db.transaction((tx) => {
    tx.delete(priceIndexAggregate).run();

    if (groups.length > 0) {
      tx.insert(priceIndexAggregate)
        .values(
          groups.map((group) => ({
            id: randomUUID(),
            ...group,
            updatedAt: now,
          })),
        )
        .run();
    }

    tx.insert(priceIndexState)
      .values({
        id: "singleton",
        lastRebuiltAt: now,
        observationCount: observations.length,
        groupCount: groups.length,
        publishedGroupCount,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: priceIndexState.id,
        set: {
          lastRebuiltAt: now,
          observationCount: observations.length,
          groupCount: groups.length,
          publishedGroupCount,
          updatedAt: now,
        },
      })
      .run();
  });

  const result = {
    observationCount: observations.length,
    groupCount: groups.length,
    publishedGroupCount,
    rebuiltAt: now,
  };

  log("rebuilt", { ...result, rebuiltAt: now.toISOString() });

  return result;
}

let inFlight: Promise<PriceIndexRebuildResult> | null = null;

/**
 * The read-path guard: the first public request after the aggregate goes
 * stale rebuilds it, and concurrent requests share one pass. The scheduled
 * tick calls `rebuildPriceIndex` directly; both paths end in the same
 * idempotent replacement.
 */
export async function ensurePriceIndexFresh(
  now: Date = new Date(),
): Promise<PriceIndexRebuildResult & { rebuilt: boolean }> {
  const state = await getPriceIndexState();

  if (isPriceIndexFresh(state?.lastRebuiltAt, now)) {
    return {
      observationCount: state?.observationCount ?? 0,
      groupCount: state?.groupCount ?? 0,
      publishedGroupCount: state?.publishedGroupCount ?? 0,
      rebuiltAt: state!.lastRebuiltAt,
      rebuilt: false,
    };
  }

  inFlight ??= rebuildPriceIndex(now).finally(() => {
    inFlight = null;
  });

  return { ...(await inFlight), rebuilt: true };
}
