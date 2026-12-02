import { randomUUID } from "node:crypto";

import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { priceItem } from "../db/price-list-schema";
import type { BulkPriceItemInput, PriceItemInput } from "./inputs";
import {
  matchesPriceItemSearch,
  normalizePriceItemCategory,
  normalizePriceItemName,
  type PriceItemKind,
} from "./price-items";

export type PriceItemRow = typeof priceItem.$inferSelect;

export type PriceItemFilter = {
  search?: string;
  kind?: PriceItemKind | "all";
  category?: string;
  includeArchived?: boolean;
  favoritesOnly?: boolean;
};

export type PriceItemListEntry = PriceItemRow & { usageCount: number };

/** One place an estimate line points back at the catalogue position. */
export type PriceItemUsage = {
  estimateId: string;
  estimateTitle: string;
  sectionTitle: string;
  itemName: string;
  unit: string;
  quantityMilli: number;
};

export type CreatePriceItemResult =
  | { ok: true; id: string }
  | { ok: false; reason: "duplicate" };

export type UpdatePriceItemResult =
  | { ok: true }
  | { ok: false; reason: "duplicate" };

/** A unique index refusal is the only error a duplicate should surface as. */
function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Error && /UNIQUE constraint failed/i.test(error.message)
  );
}

/** Unknown and foreign are the same answer: no row, and the route makes it 404. */
export async function getPriceItemForUser(
  userId: string,
  id: string,
): Promise<PriceItemRow | null> {
  const [row] = await db
    .select()
    .from(priceItem)
    .where(and(eq(priceItem.id, id), eq(priceItem.userId, userId)))
    .limit(1);

  return row ?? null;
}

/**
 * Count how many estimate lines still point at each position. Archived rows
 * keep counting: the link is history, not a live offer.
 */
async function usageCounts(
  userId: string,
  ids: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  if (ids.length === 0) return counts;

  const rows = await db
    .select({ priceItemId: estimateItem.priceItemId, total: count() })
    .from(estimateItem)
    .innerJoin(estimateSection, eq(estimateItem.sectionId, estimateSection.id))
    .innerJoin(estimate, eq(estimateSection.estimateId, estimate.id))
    .where(
      and(
        eq(estimate.userId, userId),
        inArray(estimateItem.priceItemId, [...ids]),
      ),
    )
    .groupBy(estimateItem.priceItemId);

  for (const row of rows) {
    if (row.priceItemId) counts.set(row.priceItemId, row.total);
  }

  return counts;
}

/**
 * The owner's catalogue. Archived positions leave the list and the editor
 * picker unless asked for, and the search is applied after the read because
 * SQLite's lower() does not fold Cyrillic.
 */
export async function listPriceItems(
  userId: string,
  filter: PriceItemFilter = {},
): Promise<PriceItemListEntry[]> {
  const conditions = [eq(priceItem.userId, userId)];

  if (!filter.includeArchived) conditions.push(isNull(priceItem.archivedAt));
  if (filter.favoritesOnly) conditions.push(eq(priceItem.favorite, true));

  const rows = await db
    .select()
    .from(priceItem)
    .where(and(...conditions))
    .orderBy(desc(priceItem.favorite), priceItem.normalizedName, priceItem.id);

  const category = filter.category
    ? normalizePriceItemCategory(filter.category)
    : null;
  const filtered = rows.filter((row) => {
    if (filter.kind && filter.kind !== "all" && row.kind !== filter.kind) {
      return false;
    }

    if (category !== null && row.category !== category) return false;

    return matchesPriceItemSearch(row, filter.search ?? "");
  });
  const counts = await usageCounts(
    userId,
    filtered.map((row) => row.id),
  );

  return filtered.map((row) => ({
    ...row,
    usageCount: counts.get(row.id) ?? 0,
  }));
}

/** Categories already in use, for the filter and the form suggestions. */
export async function listPriceItemCategories(
  userId: string,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ category: priceItem.category })
    .from(priceItem)
    .where(and(eq(priceItem.userId, userId), isNull(priceItem.archivedAt)))
    .orderBy(priceItem.category);

  return rows
    .map((row) => row.category)
    .filter((category) => category.length > 0);
}

export async function createPriceItem(
  userId: string,
  input: PriceItemInput,
): Promise<CreatePriceItemResult> {
  const id = randomUUID();

  try {
    await db
      .insert(priceItem)
      .values({
        id,
        userId,
        kind: input.kind,
        name: input.name,
        normalizedName: normalizePriceItemName(input.name),
        unit: input.unit,
        priceMinor: input.priceMinor,
        costMinor: input.costMinor,
        category: normalizePriceItemCategory(input.category),
        sku: input.sku,
        supplier: input.supplier,
      })
      .run();
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: "duplicate" };

    throw error;
  }

  return { ok: true, id };
}

/**
 * Save an existing position. Null means unknown or foreign (a 404), a
 * duplicate means the owner already has the same kind, name and unit.
 */
export async function updatePriceItem(
  userId: string,
  id: string,
  input: PriceItemInput,
): Promise<UpdatePriceItemResult | null> {
  if (!(await getPriceItemForUser(userId, id))) return null;

  try {
    await db
      .update(priceItem)
      .set({
        kind: input.kind,
        name: input.name,
        normalizedName: normalizePriceItemName(input.name),
        unit: input.unit,
        priceMinor: input.priceMinor,
        costMinor: input.costMinor,
        category: normalizePriceItemCategory(input.category),
        sku: input.sku,
        supplier: input.supplier,
      })
      .where(eq(priceItem.id, id))
      .run();
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: "duplicate" };

    throw error;
  }

  return { ok: true };
}

export async function setPriceItemFavorite(
  userId: string,
  id: string,
  favorite: boolean,
): Promise<boolean> {
  const result = await db
    .update(priceItem)
    .set({ favorite })
    .where(and(eq(priceItem.id, id), eq(priceItem.userId, userId)))
    .run();

  return result.changes > 0;
}

/** Archiving hides a position from the picker without touching old estimates. */
export async function setPriceItemArchived(
  userId: string,
  id: string,
  archived: boolean,
): Promise<boolean> {
  const result = await db
    .update(priceItem)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(priceItem.id, id), eq(priceItem.userId, userId)))
    .run();

  return result.changes > 0;
}

/**
 * Apply one price and/or category to many positions in a single transaction.
 * If any id is not the owner's, nothing changes and the route answers 404.
 */
export async function bulkUpdatePriceItems(
  userId: string,
  ids: readonly string[],
  input: BulkPriceItemInput,
): Promise<number | null> {
  const unique = [...new Set(ids)];

  if (unique.length === 0) return 0;

  const owned = await db
    .select({ id: priceItem.id })
    .from(priceItem)
    .where(and(eq(priceItem.userId, userId), inArray(priceItem.id, unique)));

  if (owned.length !== unique.length) return null;

  const values: { priceMinor?: number; category?: string } = {};

  if (input.priceMinor !== undefined) values.priceMinor = input.priceMinor;

  if (input.category !== undefined) {
    values.category = normalizePriceItemCategory(input.category);
  }

  if (Object.keys(values).length === 0) return 0;

  await db
    .update(priceItem)
    .set(values)
    .where(and(eq(priceItem.userId, userId), inArray(priceItem.id, unique)))
    .run();

  return unique.length;
}

/** Every estimate that still uses a position, newest first. */
export async function listPriceItemUsage(
  userId: string,
  id: string,
): Promise<PriceItemUsage[] | null> {
  if (!(await getPriceItemForUser(userId, id))) return null;

  return db
    .select({
      estimateId: estimate.id,
      estimateTitle: estimate.title,
      sectionTitle: estimateSection.title,
      itemName: estimateItem.name,
      unit: estimateItem.unit,
      quantityMilli: estimateItem.quantityMilli,
    })
    .from(estimateItem)
    .innerJoin(estimateSection, eq(estimateItem.sectionId, estimateSection.id))
    .innerJoin(estimate, eq(estimateSection.estimateId, estimate.id))
    .where(and(eq(estimate.userId, userId), eq(estimateItem.priceItemId, id)))
    .orderBy(desc(estimate.createdAt), desc(estimate.id));
}
