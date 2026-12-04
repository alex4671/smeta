import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { priceItem, workMaterial } from "../db/price-list-schema";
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
 * Whether inserting this catalogue position would create a material line:
 * either it is a material itself, or it is a work whose configured materials
 * are copied along. The editor route uses this so a plan without the material
 * capability cannot create one through the price picker, even by hand.
 */
export async function priceItemBringsMaterials(
  userId: string,
  id: string,
): Promise<boolean> {
  const item = await getPriceItemForUser(userId, id);

  if (!item) return false;
  if (item.kind === "material") return true;

  const [material] = await db
    .select({ id: workMaterial.id })
    .from(workMaterial)
    .innerJoin(priceItem, eq(workMaterial.materialPriceItemId, priceItem.id))
    .where(
      and(
        eq(workMaterial.workPriceItemId, item.id),
        eq(priceItem.userId, userId),
        isNull(priceItem.archivedAt),
      ),
    )
    .limit(1);

  return Boolean(material);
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

  // A work links through priceItemId, a material through materialPriceItemId;
  // both are uses of the catalogue position.
  const rows = await db
    .select({
      workId: estimateItem.priceItemId,
      materialId: estimateItem.materialPriceItemId,
    })
    .from(estimateItem)
    .innerJoin(estimateSection, eq(estimateItem.sectionId, estimateSection.id))
    .innerJoin(estimate, eq(estimateSection.estimateId, estimate.id))
    .where(
      and(
        eq(estimate.userId, userId),
        or(
          inArray(estimateItem.priceItemId, [...ids]),
          inArray(estimateItem.materialPriceItemId, [...ids]),
        ),
      ),
    );

  for (const row of rows) {
    if (row.workId) counts.set(row.workId, (counts.get(row.workId) ?? 0) + 1);
    if (row.materialId) {
      counts.set(row.materialId, (counts.get(row.materialId) ?? 0) + 1);
    }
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
    .where(
      and(
        eq(estimate.userId, userId),
        or(
          eq(estimateItem.priceItemId, id),
          eq(estimateItem.materialPriceItemId, id),
        ),
      ),
    )
    .orderBy(desc(estimate.createdAt), desc(estimate.id));
}

/** One material a work consumes, as the catalogue page shows it. */
export type WorkMaterialEntry = {
  id: string;
  materialPriceItemId: string;
  name: string;
  unit: string;
  priceMinor: number;
  /** The purchase price in force: the link override or the material's own. */
  costMinor: number;
  supplier: string | null;
  normQuantityMilli: number;
  wasteBasisPoints: number;
};

export type WorkMaterialInput = {
  materialPriceItemId: string;
  normQuantityMilli: number;
  wasteBasisPoints: number;
  costMinor: number | null;
  supplier: string | null;
};

export type AddWorkMaterialResult =
  | { ok: true; id: string }
  | { ok: false; reason: "missing" | "duplicate" };

/** Every material attached to a work in the owner's catalogue. */
export async function listWorkMaterials(
  userId: string,
  workPriceItemId: string,
): Promise<WorkMaterialEntry[]> {
  const rows = await db
    .select({
      id: workMaterial.id,
      materialPriceItemId: priceItem.id,
      name: priceItem.name,
      unit: priceItem.unit,
      priceMinor: priceItem.priceMinor,
      materialCostMinor: priceItem.costMinor,
      materialSupplier: priceItem.supplier,
      costOverrideMinor: workMaterial.costMinor,
      supplierOverride: workMaterial.supplier,
      normQuantityMilli: workMaterial.normQuantityMilli,
      wasteBasisPoints: workMaterial.wasteBasisPoints,
      position: workMaterial.position,
    })
    .from(workMaterial)
    .innerJoin(priceItem, eq(workMaterial.materialPriceItemId, priceItem.id))
    .where(
      and(
        eq(workMaterial.workPriceItemId, workPriceItemId),
        eq(priceItem.userId, userId),
      ),
    )
    .orderBy(workMaterial.position, workMaterial.id);

  return rows.map((row) => ({
    id: row.id,
    materialPriceItemId: row.materialPriceItemId,
    name: row.name,
    unit: row.unit,
    priceMinor: row.priceMinor,
    costMinor: row.costOverrideMinor ?? row.materialCostMinor,
    supplier: row.supplierOverride ?? row.materialSupplier,
    normQuantityMilli: row.normQuantityMilli,
    wasteBasisPoints: row.wasteBasisPoints,
  }));
}

/**
 * Attach one material position to a work. The work must be the owner's work
 * and the material must be the owner's active material, so a foreign id is the
 * same "missing" answer the route turns into a 404. A repeated pair is a
 * duplicate rather than a second row.
 */
export async function addWorkMaterial(
  userId: string,
  workPriceItemId: string,
  input: WorkMaterialInput,
): Promise<AddWorkMaterialResult> {
  const [work] = await db
    .select({ id: priceItem.id })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.id, workPriceItemId),
        eq(priceItem.userId, userId),
        eq(priceItem.kind, "work"),
      ),
    )
    .limit(1);

  const [material] = await db
    .select({ id: priceItem.id })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.id, input.materialPriceItemId),
        eq(priceItem.userId, userId),
        eq(priceItem.kind, "material"),
        isNull(priceItem.archivedAt),
      ),
    )
    .limit(1);

  if (!work || !material) return { ok: false, reason: "missing" };

  const [last] = await db
    .select({ position: workMaterial.position })
    .from(workMaterial)
    .where(eq(workMaterial.workPriceItemId, workPriceItemId))
    .orderBy(desc(workMaterial.position))
    .limit(1);
  const id = randomUUID();

  try {
    await db
      .insert(workMaterial)
      .values({
        id,
        workPriceItemId,
        materialPriceItemId: material.id,
        normQuantityMilli: input.normQuantityMilli,
        wasteBasisPoints: input.wasteBasisPoints,
        costMinor: input.costMinor,
        supplier: input.supplier,
        position: (last?.position ?? -1) + 1,
      })
      .run();
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: "duplicate" };

    throw error;
  }

  return { ok: true, id };
}

/** Detach a material from a work; old estimates keep their own snapshot. */
export async function removeWorkMaterial(
  userId: string,
  workPriceItemId: string,
  linkId: string,
): Promise<boolean> {
  const [work] = await db
    .select({ id: priceItem.id })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.id, workPriceItemId),
        eq(priceItem.userId, userId),
        eq(priceItem.kind, "work"),
      ),
    )
    .limit(1);

  if (!work) return false;

  const result = await db
    .delete(workMaterial)
    .where(
      and(
        eq(workMaterial.id, linkId),
        eq(workMaterial.workPriceItemId, workPriceItemId),
      ),
    )
    .run();

  return result.changes > 0;
}
