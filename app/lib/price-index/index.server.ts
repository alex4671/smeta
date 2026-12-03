import { eq } from "drizzle-orm";

import { db } from "../db/db.server";
import { sortedBy } from "../utils/sort";
import { priceIndexAggregate } from "../db/price-index-schema";
import {
  isPriceIndexPublished,
  toPublicPriceGroup,
  type PublicPriceGroup,
} from "./aggregate";
import { findRegion, type Region } from "./regions";

/**
 * Read models for the public price index. Only aggregate rows are read; the
 * raw price catalogue is never joined on a public request. A region or a
 * category that has never been observed is missing, not an empty page.
 */

export type RegionSummary = {
  code: string;
  name: string;
  /** Distinct categories with at least one published figure. */
  categories: number;
  updatedAt: Date | null;
};

export type RegionIndex = {
  code: string;
  name: string;
  groups: PublicPriceGroup[];
  /** The newest aggregate row in the region, for "обновлено". */
  updatedAt: Date | null;
};

export type CategoryIndex = {
  code: string;
  name: string;
  slug: string;
  label: string;
  groups: PublicPriceGroup[];
  published: boolean;
  updatedAt: Date | null;
};

type AggregateRow = typeof priceIndexAggregate.$inferSelect;

function toGroup(row: AggregateRow): PublicPriceGroup {
  return toPublicPriceGroup(row);
}

function newest(rows: readonly AggregateRow[]): Date | null {
  return rows.reduce<Date | null>(
    (latest, row) =>
      latest === null || row.updatedAt.getTime() > latest.getTime()
        ? row.updatedAt
        : latest,
    null,
  );
}

async function readAll(): Promise<AggregateRow[]> {
  return db
    .select()
    .from(priceIndexAggregate)
    .orderBy(
      priceIndexAggregate.region,
      priceIndexAggregate.categorySlug,
      priceIndexAggregate.unitKey,
    );
}

export async function listRegionSummaries(): Promise<RegionSummary[]> {
  const rows = await readAll();
  const summaries = new Map<
    string,
    { region: Region; categories: Set<string>; updatedAt: Date | null }
  >();

  for (const row of rows) {
    if (!isPriceIndexPublished(row)) continue;

    const region = findRegion(row.region);

    if (!region) continue;

    const summary = summaries.get(region.code) ?? {
      region,
      categories: new Set<string>(),
      updatedAt: null,
    };

    summary.categories.add(row.categorySlug);

    if (
      summary.updatedAt === null ||
      row.updatedAt.getTime() > summary.updatedAt.getTime()
    ) {
      summary.updatedAt = row.updatedAt;
    }

    summaries.set(region.code, summary);
  }

  return sortedBy(
    [...summaries.values()].map((summary) => ({
      code: summary.region.code,
      name: summary.region.name,
      categories: summary.categories.size,
      updatedAt: summary.updatedAt,
    })),
    (left, right) => left.name.localeCompare(right.name, "ru"),
  );
}

export async function getRegionIndex(
  code: string | undefined,
): Promise<RegionIndex | null> {
  const region = findRegion(code);

  if (!region) return null;

  const rows = await db
    .select()
    .from(priceIndexAggregate)
    .where(eq(priceIndexAggregate.region, region.code))
    .orderBy(priceIndexAggregate.categorySlug, priceIndexAggregate.unitKey);

  if (rows.length === 0) return null;

  return {
    code: region.code,
    name: region.name,
    groups: rows.map(toGroup),
    updatedAt: newest(rows),
  };
}

export async function getCategoryIndex(
  code: string | undefined,
  slug: string | undefined,
): Promise<CategoryIndex | null> {
  const region = findRegion(code);

  if (!region || !slug) return null;

  const rows = await db
    .select()
    .from(priceIndexAggregate)
    .where(eq(priceIndexAggregate.region, region.code))
    .orderBy(priceIndexAggregate.unitKey);

  const matching = rows.filter((row) => row.categorySlug === slug);

  if (matching.length === 0) return null;

  const groups = matching.map(toGroup);

  return {
    code: region.code,
    name: region.name,
    slug,
    label: matching[0]?.categoryLabel ?? slug,
    groups,
    published: groups.some((group) => group.published),
    updatedAt: newest(matching),
  };
}

/** Other regions where the same category has a published figure. */
export async function listRegionsForCategory(
  slug: string,
): Promise<RegionSummary[]> {
  const rows = await readAll();
  const summaries = new Map<string, RegionSummary>();

  for (const row of rows) {
    if (row.categorySlug !== slug || !isPriceIndexPublished(row)) continue;

    const region = findRegion(row.region);

    if (!region) continue;

    const existing = summaries.get(region.code);

    summaries.set(region.code, {
      code: region.code,
      name: region.name,
      categories: (existing?.categories ?? 0) + 1,
      updatedAt: newest([row]) ?? existing?.updatedAt ?? null,
    });
  }

  return sortedBy([...summaries.values()], (left, right) =>
    left.name.localeCompare(right.name, "ru"),
  );
}
