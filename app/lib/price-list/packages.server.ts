import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import {
  priceItem,
  pricePackage,
  pricePackageItem,
} from "../db/price-list-schema";

import {
  getEstimateForUser,
  type EstimateItem,
} from "../estimates/estimates.server";
import { lineTotalMinor, materialQuantityMilli } from "../estimates/totals";
import { normalizePriceItemCategory } from "./price-items";

export type PricePackageRow = typeof pricePackage.$inferSelect;
export type PricePackageItemRow = typeof pricePackageItem.$inferSelect;

/** One line of a package, as the edit page and the picker show it. */
export type PricePackageLine = PricePackageItemRow & {
  /** The linked catalogue position still exists but has been archived. */
  archived: boolean;
};

export type PricePackageDetail = PricePackageRow & {
  items: PricePackageLine[];
};

/** A list row: the package fields, the lines and their count. */
export type PricePackageEntry = PricePackageRow & {
  lineCount: number;
  /** Sum of quantity × unit price for the package's own prices. */
  totalMinor: number;
  items: PricePackageLine[];
};

/**
 * A line supplied by a package creator. `parentIndex` points at another line
 * of the same input array, so a material can be saved with the work it
 * belongs to before either row has an identifier.
 */
export type PricePackageLineInput = {
  priceItemId: string | null;
  parentIndex: number | null;
  kind: string;
  name: string;
  unit: string;
  quantityMilli: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  normQuantityMilli: number;
  wasteBasisPoints: number;
  clientVisible: boolean;
  /** standard | comfort | premium; null means common to every offer. */
  variantGroup?: string | null;
};

export type PricePackageInput = {
  name: string;
  description: string;
  category: string;
  lines: readonly PricePackageLineInput[];
};

export type PricePackageMetaInput = {
  name: string;
  description: string;
  category: string;
};

export type PricePackageInsertTarget =
  | { sectionId: string }
  | { newSectionTitle: string };

export type PricePackageInsertResult =
  | { ok: true; sectionId: string; itemIds: string[] }
  | { ok: false; reason: "empty" };

function kindOf(value: string): string {
  return value === "material" || value === "free" ? value : "work";
}

/** The estimate line's own catalogue link: a work uses price_id, a material
 * the material link. A free line has none, and stays a free package line. */
function linkedPriceItemId(item: EstimateItem): string | null {
  return item.priceItemId ?? item.materialPriceItemId ?? null;
}

function toPackageLine(item: EstimateItem): PricePackageLineInput {
  return {
    priceItemId: linkedPriceItemId(item),
    parentIndex: null,
    kind: kindOf(item.kind),
    name: item.name,
    unit: item.unit,
    quantityMilli: item.quantityMilli,
    unitPriceMinor: item.unitPriceMinor,
    costPriceMinor: item.costPriceMinor,
    normQuantityMilli: item.normQuantityMilli,
    wasteBasisPoints: item.wasteBasisPoints,
    clientVisible: item.clientVisible,
    variantGroup: item.kind === "work" ? null : item.variantGroup,
  };
}

/** Set parentIndex from the estimate's parent link when both lines are saved. */
function linkParents(
  source: readonly EstimateItem[],
  lines: PricePackageLineInput[],
): void {
  const indexById = new Map(source.map((item, index) => [item.id, index]));

  source.forEach((item, index) => {
    if (!item.parentItemId) return;

    const parentIndex = indexById.get(item.parentItemId);

    if (parentIndex !== undefined) lines[index]!.parentIndex = parentIndex;
  });
}

async function insertPackage(
  userId: string,
  input: PricePackageInput,
): Promise<string> {
  const id = randomUUID();

  db.transaction((tx) => {
    tx.insert(pricePackage)
      .values({
        id,
        userId,
        name: input.name,
        description: input.description,
        category: normalizePriceItemCategory(input.category),
      })
      .run();

    const lineIds = input.lines.map(() => randomUUID());

    input.lines.forEach((line, position) => {
      tx.insert(pricePackageItem)
        .values({
          id: lineIds[position]!,
          packageId: id,
          priceItemId: line.priceItemId,
          parentItemId: null,
          kind: kindOf(line.kind),
          name: line.name,
          unit: line.unit,
          quantityMilli: line.quantityMilli,
          unitPriceMinor: line.unitPriceMinor,
          costPriceMinor: line.costPriceMinor,
          normQuantityMilli: line.normQuantityMilli,
          wasteBasisPoints: line.wasteBasisPoints,
          clientVisible: line.clientVisible,
          variantGroup: kindOf(line.kind) === "work" ? null : line.variantGroup,
          position,
        })
        .run();
    });

    // Parent links are set in a second pass: the parent row may come later in
    // the input array, and the foreign key is checked immediately.
    input.lines.forEach((line, position) => {
      if (line.parentIndex === null) return;

      tx.update(pricePackageItem)
        .set({ parentItemId: lineIds[line.parentIndex] ?? null })
        .where(eq(pricePackageItem.id, lineIds[position]!))
        .run();
    });
  });

  return id;
}

/** Every package of the owner, newest first, with a line count for the list. */
/** Integer kopeck: the package's own prices, not the current catalogue. */
export function packageTotalMinor(
  items: readonly Pick<PricePackageLine, "quantityMilli" | "unitPriceMinor">[],
): number {
  return items.reduce(
    (total, item) =>
      total + lineTotalMinor(item.quantityMilli, item.unitPriceMinor),
    0,
  );
}

export async function listPricePackages(
  userId: string,
): Promise<PricePackageEntry[]> {
  const rows = await db
    .select()
    .from(pricePackage)
    .where(eq(pricePackage.userId, userId))
    .orderBy(desc(pricePackage.createdAt), desc(pricePackage.id));

  if (rows.length === 0) return [];

  const lines = await db
    .select()
    .from(pricePackageItem)
    .where(
      inArray(
        pricePackageItem.packageId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(pricePackageItem.position, pricePackageItem.id);
  const priceItemIds = lines
    .map((line) => line.priceItemId)
    .filter((value): value is string => value !== null);
  const archived = new Map<string, boolean>();

  if (priceItemIds.length > 0) {
    const catalogue = await db
      .select({ id: priceItem.id, archivedAt: priceItem.archivedAt })
      .from(priceItem)
      .where(inArray(priceItem.id, priceItemIds));

    for (const item of catalogue) {
      archived.set(item.id, item.archivedAt !== null);
    }
  }

  const byPackage = new Map<string, PricePackageLine[]>();

  for (const line of lines) {
    const entry: PricePackageLine = {
      ...line,
      archived: line.priceItemId
        ? (archived.get(line.priceItemId) ?? false)
        : false,
    };
    const list = byPackage.get(line.packageId) ?? [];

    list.push(entry);
    byPackage.set(line.packageId, list);
  }

  return rows.map((row) => {
    const items = byPackage.get(row.id) ?? [];

    return {
      ...row,
      lineCount: items.length,
      totalMinor: packageTotalMinor(items),
      items,
    };
  });
}

/**
 * One package with its ordered lines, scoped to the owner. Null means
 * unknown, somebody else's row, or a deleted row: the route answers 404.
 */
export async function getPricePackageForUser(
  userId: string,
  id: string,
): Promise<PricePackageDetail | null> {
  const [row] = await db
    .select()
    .from(pricePackage)
    .where(and(eq(pricePackage.id, id), eq(pricePackage.userId, userId)))
    .limit(1);

  if (!row) return null;

  const items = await db
    .select()
    .from(pricePackageItem)
    .where(eq(pricePackageItem.packageId, id))
    .orderBy(pricePackageItem.position, pricePackageItem.id);
  const priceItemIds = items
    .map((item) => item.priceItemId)
    .filter((value): value is string => value !== null);
  const archived = new Map<string, boolean>();

  if (priceItemIds.length > 0) {
    const catalogue = await db
      .select({ id: priceItem.id, archivedAt: priceItem.archivedAt })
      .from(priceItem)
      .where(inArray(priceItem.id, priceItemIds));

    for (const item of catalogue) {
      archived.set(item.id, item.archivedAt !== null);
    }
  }

  return {
    ...row,
    items: items.map((item) => ({
      ...item,
      archived: item.priceItemId
        ? (archived.get(item.priceItemId) ?? false)
        : false,
    })),
  };
}

/** Create an empty or manually filled package. */
export async function createPricePackage(
  userId: string,
  input: PricePackageInput,
): Promise<string> {
  return insertPackage(userId, input);
}

/**
 * Save a section of an owned estimate as a package. The estimate is read
 * through the normal owner-scoped reader, so the snapshot carries the same
 * derived material quantities that the editor shows. Null means the estimate
 * or the section is unknown or foreign; nothing is written.
 */
export async function createPricePackageFromSection(
  userId: string,
  estimateId: string,
  sectionId: string,
  name: string,
): Promise<string | null> {
  const detail = await getEstimateForUser(userId, estimateId);

  if (!detail) return null;

  const section = detail.sections.find((entry) => entry.id === sectionId);

  if (!section) return null;

  const lines = section.items.map(toPackageLine);
  linkParents(section.items, lines);

  return insertPackage(userId, {
    name: name.trim().length > 0 ? name.trim() : section.title,
    description: "",
    category: "",
    lines,
  });
}

/**
 * Save selected estimate lines as a package. The saved order is the estimate
 * order, not the browser's checkbox order. Null means an id is missing,
 * foreign or belongs to another estimate; nothing is written.
 */
export async function createPricePackageFromItems(
  userId: string,
  estimateId: string,
  itemIds: readonly string[],
  name: string,
): Promise<string | null> {
  const wanted = [...new Set(itemIds)];

  if (wanted.length === 0) return null;

  const detail = await getEstimateForUser(userId, estimateId);

  if (!detail) return null;

  const allItems = detail.sections.flatMap((section) => section.items);
  const selected = allItems.filter((item) => wanted.includes(item.id));

  // Every requested id must be a line of this estimate, or the whole save is
  // a 404 rather than a silently smaller package.
  if (selected.length !== wanted.length) return null;

  const lines = selected.map(toPackageLine);
  linkParents(selected, lines);

  return insertPackage(userId, {
    name: name.trim().length > 0 ? name.trim() : "Пакет работ",
    description: "",
    category: "",
    lines,
  });
}

/** Save the package name and notes. False means unknown or foreign. */
export async function updatePricePackage(
  userId: string,
  id: string,
  input: PricePackageMetaInput,
): Promise<boolean> {
  if (!(await getPricePackageForUser(userId, id))) return false;

  await db
    .update(pricePackage)
    .set({
      name: input.name,
      description: input.description,
      category: normalizePriceItemCategory(input.category),
    })
    .where(eq(pricePackage.id, id))
    .run();

  return true;
}

export async function deletePricePackage(
  userId: string,
  id: string,
): Promise<boolean> {
  const result = await db
    .delete(pricePackage)
    .where(and(eq(pricePackage.id, id), eq(pricePackage.userId, userId)))
    .run();

  return result.changes > 0;
}

async function nextPackageLinePosition(packageId: string): Promise<number> {
  const [last] = await db
    .select({ position: pricePackageItem.position })
    .from(pricePackageItem)
    .where(eq(pricePackageItem.packageId, packageId))
    .orderBy(desc(pricePackageItem.position))
    .limit(1);

  return (last?.position ?? -1) + 1;
}

/**
 * Append a catalogue position to a package, snapshotting its current values.
 * The position may be archived: a package may keep a retired line, and the
 * picker marks it rather than dropping the snapshot.
 */
export async function addPricePackageLine(
  userId: string,
  packageId: string,
  priceItemId: string,
  quantityMilli: number,
): Promise<boolean> {
  if (!(await getPricePackageForUser(userId, packageId))) return false;

  const [template] = await db
    .select()
    .from(priceItem)
    .where(and(eq(priceItem.id, priceItemId), eq(priceItem.userId, userId)))
    .limit(1);

  if (!template) return false;

  await db
    .insert(pricePackageItem)
    .values({
      id: randomUUID(),
      packageId,
      priceItemId: template.id,
      parentItemId: null,
      kind: kindOf(template.kind),
      name: template.name,
      unit: template.unit,
      quantityMilli,
      unitPriceMinor: template.priceMinor,
      costPriceMinor: template.costMinor,
      normQuantityMilli: 0,
      wasteBasisPoints: 0,
      clientVisible: true,
      variantGroup: null,
      position: await nextPackageLinePosition(packageId),
    })
    .run();

  return true;
}

/**
 * Edit a package line's quantity and, for a material or free line, its budget
 * variant group. Changing the package never rewrites an estimate that already
 * used it.
 */
export async function updatePricePackageLineQuantity(
  userId: string,
  packageId: string,
  lineId: string,
  quantityMilli: number,
  variantGroup?: string | null,
): Promise<boolean> {
  if (!(await getPricePackageForUser(userId, packageId))) return false;

  const patch: { quantityMilli: number; variantGroup?: string | null } = {
    quantityMilli,
  };

  if (variantGroup !== undefined) patch.variantGroup = variantGroup;

  const result = await db
    .update(pricePackageItem)
    .set(patch)
    .where(
      and(
        eq(pricePackageItem.id, lineId),
        eq(pricePackageItem.packageId, packageId),
      ),
    )
    .run();

  return result.changes > 0;
}

export async function removePricePackageLine(
  userId: string,
  packageId: string,
  lineId: string,
): Promise<boolean> {
  if (!(await getPricePackageForUser(userId, packageId))) return false;

  const result = await db
    .delete(pricePackageItem)
    .where(
      and(
        eq(pricePackageItem.id, lineId),
        eq(pricePackageItem.packageId, packageId),
      ),
    )
    .run();

  return result.changes > 0;
}

function safeMaterialQuantity(
  parentQuantityMilli: number,
  normQuantityMilli: number,
  wasteBasisPoints: number,
  fallback: number,
): number {
  try {
    return materialQuantityMilli(
      parentQuantityMilli,
      normQuantityMilli,
      wasteBasisPoints,
    );
  } catch {
    return fallback;
  }
}

/**
 * Insert every package line into an owned estimate in one transaction, either
 * into a chosen section or into a new one. Each line becomes a new estimate
 * row with a new identifier, copying the package's snapshot of name, unit,
 * price, cost, norm, waste and visibility; the package itself is not read
 * again after the snapshot query and is never mutated.
 *
 * A work-material pair is rebuilt with the new parent id, and the material
 * quantity is derived from the work quantity, its norm and waste. The free
 * estimate limit is deliberately not checked here: it guards creation, not
 * adding lines to an estimate that already exists. Null means the estimate or
 * package is unknown or foreign and nothing was written.
 */
export async function insertPricePackage(
  userId: string,
  estimateId: string,
  packageId: string,
  target: PricePackageInsertTarget,
): Promise<PricePackageInsertResult | null> {
  return db.transaction((tx) => {
    const [ownedEstimate] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .all();

    if (!ownedEstimate) return null;

    const [ownedPackage] = tx
      .select({ id: pricePackage.id })
      .from(pricePackage)
      .where(
        and(eq(pricePackage.id, packageId), eq(pricePackage.userId, userId)),
      )
      .all();

    if (!ownedPackage) return null;

    const lines = tx
      .select()
      .from(pricePackageItem)
      .where(eq(pricePackageItem.packageId, packageId))
      .orderBy(pricePackageItem.position, pricePackageItem.id)
      .all();

    if (lines.length === 0) {
      return { ok: false, reason: "empty" } as const;
    }

    let sectionId: string;
    let startPosition: number;

    if ("sectionId" in target) {
      const [section] = tx
        .select({ id: estimateSection.id })
        .from(estimateSection)
        .where(
          and(
            eq(estimateSection.id, target.sectionId),
            eq(estimateSection.estimateId, estimateId),
          ),
        )
        .all();

      if (!section) return null;

      sectionId = section.id;
    } else {
      const [lastSection] = tx
        .select({ position: estimateSection.position })
        .from(estimateSection)
        .where(eq(estimateSection.estimateId, estimateId))
        .orderBy(desc(estimateSection.position))
        .all();
      const title =
        target.newSectionTitle.trim().length > 0
          ? target.newSectionTitle.trim()
          : "Пакет работ";

      sectionId = randomUUID();

      tx.insert(estimateSection)
        .values({
          id: sectionId,
          estimateId,
          title,
          position: (lastSection?.position ?? -1) + 1,
        })
        .run();
    }

    const [lastItem] = tx
      .select({ position: estimateItem.position })
      .from(estimateItem)
      .where(eq(estimateItem.sectionId, sectionId))
      .orderBy(desc(estimateItem.position))
      .all();

    startPosition = (lastItem?.position ?? -1) + 1;

    const lineIds = lines.map(() => randomUUID());
    const sourceIdToNewId = new Map(
      lines.map((line, index) => [line.id, lineIds[index]!]),
    );

    lines.forEach((line, index) => {
      const isMaterial = line.kind === "material";

      tx.insert(estimateItem)
        .values({
          id: lineIds[index]!,
          sectionId,
          name: line.name,
          unit: line.unit,
          quantityMilli: line.quantityMilli,
          unitPriceMinor: line.unitPriceMinor,
          priceItemId: isMaterial ? null : line.priceItemId,
          kind: kindOf(line.kind),
          parentItemId: null,
          materialPriceItemId: isMaterial ? line.priceItemId : null,
          normQuantityMilli: line.normQuantityMilli,
          wasteBasisPoints: line.wasteBasisPoints,
          costPriceMinor: line.costPriceMinor,
          clientVisible: line.clientVisible,
          variantGroup: kindOf(line.kind) === "work" ? null : line.variantGroup,
          position: startPosition + index,
        })
        .run();
    });

    // Rebuild parent links and derive the attached material quantity from the
    // new work line, exactly like the normal estimate read does.
    for (const [index, line] of lines.entries()) {
      if (!line.parentItemId) continue;

      const parentNewId = sourceIdToNewId.get(line.parentItemId);

      if (!parentNewId) continue;

      const [parent] = tx
        .select({
          quantityMilli: estimateItem.quantityMilli,
          kind: estimateItem.kind,
        })
        .from(estimateItem)
        .where(eq(estimateItem.id, parentNewId))
        .all();

      if (!parent) continue;

      const quantityMilli =
        line.kind === "material"
          ? safeMaterialQuantity(
              parent.quantityMilli,
              line.normQuantityMilli,
              line.wasteBasisPoints,
              line.quantityMilli,
            )
          : line.quantityMilli;

      tx.update(estimateItem)
        .set({ parentItemId: parentNewId, quantityMilli })
        .where(eq(estimateItem.id, lineIds[index]!))
        .run();
    }

    tx.update(estimate)
      .set({ updatedAt: new Date() })
      .where(eq(estimate.id, estimateId))
      .run();

    return { ok: true, sectionId, itemIds: lineIds } as const;
  });
}
