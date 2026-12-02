import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { priceItem } from "../db/price-list-schema";
import { assertEstimateCreationAllowedInTransaction } from "./estimate-access.server";
import type { EstimateItemInput, EstimateMetaInput } from "./inputs";
import { findEstimateTemplate } from "./templates";
import {
  computeEstimateDocument,
  type AdjustmentKind,
  type EstimateAdjustment,
  type EstimateSectionInput,
} from "./totals";

export type EstimateRow = typeof estimate.$inferSelect;
export type EstimateSectionRow = typeof estimateSection.$inferSelect;
export type EstimateItemRow = typeof estimateItem.$inferSelect;

export type EstimateItem = EstimateItemRow & {
  totalMinor: number;
};

export type EstimateSection = EstimateSectionRow & {
  items: EstimateItem[];
  totalMinor: number;
};

export type EstimateSummary = {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
  sectionCount: number;
  totalMinor: number;
};

export type EstimateDetail = Omit<EstimateSummary, "totalMinor"> & {
  number: string | null;
  documentDate: Date | null;
  validUntil: Date | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
  adjustment: EstimateAdjustment;
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
  sections: EstimateSection[];
};

export type ReorderDirection = "up" | "down";

type SectionWithItems = EstimateSectionRow & {
  items: EstimateItemRow[];
};

/**
 * Load the sections and lines of several estimates in two queries, then group
 * them by estimate. The list page and the editor use the same read shape, so
 * their totals cannot drift apart.
 */
async function loadSectionsByEstimate(
  estimateIds: readonly string[],
): Promise<Map<string, SectionWithItems[]>> {
  const byEstimate = new Map<string, SectionWithItems[]>();

  if (estimateIds.length === 0) return byEstimate;

  const sections = await db
    .select()
    .from(estimateSection)
    .where(inArray(estimateSection.estimateId, estimateIds))
    .orderBy(estimateSection.position, estimateSection.id);

  for (const section of sections) {
    const list = byEstimate.get(section.estimateId) ?? [];
    list.push({ ...section, items: [] });
    byEstimate.set(section.estimateId, list);
  }

  const sectionIds = sections.map((section) => section.id);

  if (sectionIds.length > 0) {
    const items = await db
      .select()
      .from(estimateItem)
      .where(inArray(estimateItem.sectionId, sectionIds))
      .orderBy(estimateItem.position, estimateItem.id);
    const sectionsById = new Map(
      sections.map((section) => [section.id, section]),
    );

    for (const item of items) {
      const section = sectionsById.get(item.sectionId);
      if (!section) continue;

      const list = byEstimate.get(section.estimateId) ?? [];
      const target = list.find((entry) => entry.id === section.id);
      target?.items.push(item);
    }
  }

  return byEstimate;
}

function adjustmentFromRow(row: EstimateRow): EstimateAdjustment {
  // The column is free text so a future kind cannot break the reader. Only the
  // two known non-none kinds carry a percentage.
  const kind: AdjustmentKind =
    row.adjustmentKind === "discount" || row.adjustmentKind === "markup"
      ? row.adjustmentKind
      : "none";

  return {
    kind,
    basisPoints: kind === "none" ? 0 : row.adjustmentBasisPoints,
  };
}

function withTotals(
  sections: readonly SectionWithItems[],
  adjustment: EstimateAdjustment = { kind: "none", basisPoints: 0 },
): {
  sections: EstimateSection[];
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
} {
  const totals = computeEstimateDocument(
    sections.map<EstimateSectionInput>((section) => ({
      items: section.items.map((item) => ({
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
      })),
    })),
    adjustment,
  );

  return {
    subtotalMinor: totals.subtotalMinor,
    adjustmentMinor: totals.adjustmentMinor,
    totalMinor: totals.totalMinor,
    sections: sections.map((section, sectionIndex) => {
      const sectionTotals = totals.sections[sectionIndex];
      const lineTotals = sectionTotals?.lineTotalsMinor ?? [];

      return {
        ...section,
        totalMinor: sectionTotals?.totalMinor ?? 0,
        items: section.items.map((item, itemIndex) => ({
          ...item,
          totalMinor: lineTotals[itemIndex] ?? 0,
        })),
      };
    }),
  };
}

/** True only for the owner; another user's estimate is indistinguishable from a missing one. */
export async function ownsEstimate(
  userId: string,
  estimateId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: estimate.id })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  return Boolean(row);
}

/** The row's revision, used by the offline draft's conflict guard. */
export async function getEstimateUpdatedAt(
  userId: string,
  estimateId: string,
): Promise<Date | null> {
  const [row] = await db
    .select({ updatedAt: estimate.updatedAt })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  return row?.updatedAt ?? null;
}

/** Bump the document revision after a child-row edit. */
async function touchEstimate(estimateId: string): Promise<void> {
  await db
    .update(estimate)
    .set({ updatedAt: new Date() })
    .where(eq(estimate.id, estimateId))
    .run();
}

async function findOwnedSection(
  userId: string,
  estimateId: string,
  sectionId: string,
): Promise<EstimateSectionRow | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const [row] = await db
    .select()
    .from(estimateSection)
    .where(
      and(
        eq(estimateSection.id, sectionId),
        eq(estimateSection.estimateId, estimateId),
      ),
    )
    .limit(1);

  return row ?? null;
}

async function findOwnedItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
): Promise<EstimateItemRow | null> {
  const section = await findOwnedSection(userId, estimateId, sectionId);

  if (!section) return null;

  const [row] = await db
    .select()
    .from(estimateItem)
    .where(
      and(eq(estimateItem.id, itemId), eq(estimateItem.sectionId, sectionId)),
    )
    .limit(1);

  return row ?? null;
}

/** The item fields a draft guard compares against. Null means missing/foreign. */
export async function readEstimateItemValues(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
): Promise<EstimateItemInput | null> {
  const item = await findOwnedItem(userId, estimateId, sectionId, itemId);

  if (!item) return null;

  return {
    name: item.name,
    unit: item.unit,
    quantityMilli: item.quantityMilli,
    unitPriceMinor: item.unitPriceMinor,
  };
}

/**
 * The current user's estimates, newest first. Only the owner's rows are read;
 * another user's estimate is indistinguishable from a missing one.
 */
export async function listEstimates(
  userId: string,
): Promise<EstimateSummary[]> {
  const rows = await db
    .select()
    .from(estimate)
    .where(eq(estimate.userId, userId))
    .orderBy(desc(estimate.createdAt), desc(estimate.id));

  if (rows.length === 0) return [];

  const sectionsByEstimate = await loadSectionsByEstimate(
    rows.map((row) => row.id),
  );

  return rows.map((row) => {
    const sections = sectionsByEstimate.get(row.id) ?? [];
    const totals = withTotals(sections, adjustmentFromRow(row));

    return {
      id: row.id,
      title: row.title,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      sectionCount: sections.length,
      totalMinor: totals.totalMinor,
    };
  });
}

/**
 * One estimate with its sections and lines, scoped to the owner. Null means
 * unknown or somebody else's row; the caller turns both into a 404.
 */
export async function getEstimateForUser(
  userId: string,
  estimateId: string,
): Promise<EstimateDetail | null> {
  const [row] = await db
    .select()
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  if (!row) return null;

  const sectionsByEstimate = await loadSectionsByEstimate([row.id]);
  const sections = sectionsByEstimate.get(row.id) ?? [];
  const adjustment = adjustmentFromRow(row);
  const totals = withTotals(sections, adjustment);

  return {
    id: row.id,
    title: row.title,
    number: row.number,
    documentDate: row.documentDate,
    validUntil: row.validUntil,
    clientName: row.clientName,
    clientPhone: row.clientPhone,
    objectName: row.objectName,
    address: row.address,
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sectionCount: sections.length,
    adjustment,
    subtotalMinor: totals.subtotalMinor,
    adjustmentMinor: totals.adjustmentMinor,
    totalMinor: totals.totalMinor,
    sections: totals.sections,
  };
}

/**
 * Create a blank estimate and return its identifier for the redirect. The
 * free limit is counted and the row inserted in one synchronous transaction,
 * so no route and no concurrent create can bypass it.
 */
export async function createEstimate(
  userId: string,
  title = "Новая смета",
): Promise<string> {
  const entitlements = await getEntitlements(userId);
  const id = randomUUID();

  db.transaction((tx) => {
    assertEstimateCreationAllowedInTransaction(
      tx,
      userId,
      entitlements.limits.estimates,
    );
    tx.insert(estimate).values({ id, userId, title }).run();
  });

  return id;
}

/**
 * Create an estimate from one of the built-in templates: the template's
 * sections and lines are copied into new rows, so later edits never touch the
 * template. An unknown template id returns null. The free limit is counted
 * inside the same transaction as the first insert, exactly like a blank
 * estimate, so a template cannot slip past the paywall.
 */
export async function createEstimateFromTemplate(
  userId: string,
  templateId: string,
): Promise<string | null> {
  const template = findEstimateTemplate(templateId);

  if (!template) return null;

  const entitlements = await getEntitlements(userId);
  const estimateId = randomUUID();

  db.transaction((tx) => {
    assertEstimateCreationAllowedInTransaction(
      tx,
      userId,
      entitlements.limits.estimates,
    );
    tx.insert(estimate)
      .values({ id: estimateId, userId, title: template.title })
      .run();

    template.sections.forEach((section, sectionPosition) => {
      const sectionId = randomUUID();

      tx.insert(estimateSection)
        .values({
          id: sectionId,
          estimateId,
          title: section.title,
          position: sectionPosition,
        })
        .run();

      section.items.forEach((item, itemPosition) => {
        tx.insert(estimateItem)
          .values({
            id: randomUUID(),
            sectionId,
            name: item.name,
            unit: item.unit,
            quantityMilli: item.quantityMilli,
            unitPriceMinor: item.unitPriceMinor,
            position: itemPosition,
          })
          .run();
      });
    });
  });

  return estimateId;
}

/**
 * Delete one estimate the user owns. The foreign key cascades remove its
 * sections and lines. False means unknown or foreign, which the route reports
 * as 404 rather than 403.
 */
export async function deleteEstimate(
  userId: string,
  estimateId: string,
): Promise<boolean> {
  const result = await db
    .delete(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .run();

  return result.changes > 0;
}

/** Save the document block. False means unknown or foreign, never forbidden. */
export async function updateEstimateMeta(
  userId: string,
  estimateId: string,
  input: EstimateMetaInput,
): Promise<boolean> {
  if (!(await ownsEstimate(userId, estimateId))) return false;

  await db
    .update(estimate)
    .set({
      title: input.title,
      number: input.number,
      documentDate: input.documentDate,
      validUntil: input.validUntil,
      clientName: input.clientName,
      clientPhone: input.clientPhone,
      objectName: input.objectName,
      address: input.address,
      note: input.note,
    })
    .where(eq(estimate.id, estimateId))
    .run();

  return true;
}

/** Save the one document-level discount or markup. */
export async function setEstimateAdjustment(
  userId: string,
  estimateId: string,
  adjustment: EstimateAdjustment,
): Promise<boolean> {
  // Validate the kind and the range before touching the row.
  computeEstimateDocument([], adjustment);

  if (!(await ownsEstimate(userId, estimateId))) return false;

  await db
    .update(estimate)
    .set({
      adjustmentKind: adjustment.kind,
      adjustmentBasisPoints: adjustment.basisPoints,
    })
    .where(eq(estimate.id, estimateId))
    .run();

  return true;
}

async function nextSectionPosition(estimateId: string): Promise<number> {
  const [last] = await db
    .select({ position: estimateSection.position })
    .from(estimateSection)
    .where(eq(estimateSection.estimateId, estimateId))
    .orderBy(desc(estimateSection.position))
    .limit(1);

  return (last?.position ?? -1) + 1;
}

/** Append a section. Null means unknown or foreign estimate. */
export async function addSection(
  userId: string,
  estimateId: string,
  title = "Новый раздел",
): Promise<string | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const id = randomUUID();

  await db
    .insert(estimateSection)
    .values({
      id,
      estimateId,
      title,
      position: await nextSectionPosition(estimateId),
    })
    .run();

  await touchEstimate(estimateId);

  return id;
}

export async function renameSection(
  userId: string,
  estimateId: string,
  sectionId: string,
  title: string,
): Promise<boolean> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return false;

  await db
    .update(estimateSection)
    .set({ title })
    .where(eq(estimateSection.id, sectionId))
    .run();

  await touchEstimate(estimateId);

  return true;
}

export async function deleteSection(
  userId: string,
  estimateId: string,
  sectionId: string,
): Promise<boolean> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return false;

  await db
    .delete(estimateSection)
    .where(eq(estimateSection.id, sectionId))
    .run();

  await touchEstimate(estimateId);

  return true;
}

/**
 * Move a section one step. Reassigns the whole ordered list's positions so a
 * legacy duplicate position cannot make the swap a no-op.
 */
export async function moveSection(
  userId: string,
  estimateId: string,
  sectionId: string,
  direction: ReorderDirection,
): Promise<boolean> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return false;

  const rows = await db
    .select({ id: estimateSection.id })
    .from(estimateSection)
    .where(eq(estimateSection.estimateId, estimateId))
    .orderBy(estimateSection.position, estimateSection.id);
  const index = rows.findIndex((row) => row.id === sectionId);
  const target = direction === "up" ? index - 1 : index + 1;

  if (index < 0 || target < 0 || target >= rows.length) return true;

  const reordered = [...rows];
  [reordered[index], reordered[target]] = [
    reordered[target]!,
    reordered[index]!,
  ];

  db.transaction((tx) => {
    reordered.forEach((row, position) => {
      tx.update(estimateSection)
        .set({ position })
        .where(eq(estimateSection.id, row.id))
        .run();
    });
  });

  await touchEstimate(estimateId);

  return true;
}

async function nextItemPosition(sectionId: string): Promise<number> {
  const [last] = await db
    .select({ position: estimateItem.position })
    .from(estimateItem)
    .where(eq(estimateItem.sectionId, sectionId))
    .orderBy(desc(estimateItem.position))
    .limit(1);

  return (last?.position ?? -1) + 1;
}

/** Append a line. Null means the section is unknown, foreign or off-estimate. */
export async function addItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  input: EstimateItemInput = {
    name: "Новая позиция",
    unit: "шт.",
    quantityMilli: 0,
    unitPriceMinor: 0,
  },
): Promise<string | null> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return null;

  const id = randomUUID();

  await db
    .insert(estimateItem)
    .values({
      id,
      sectionId,
      name: input.name,
      unit: input.unit,
      quantityMilli: input.quantityMilli,
      unitPriceMinor: input.unitPriceMinor,
      position: await nextItemPosition(sectionId),
    })
    .run();

  await touchEstimate(estimateId);

  return id;
}

/**
 * Append a line from the owner's price list. The line copies the name, unit
 * and price and keeps only a nullable link to the catalogue position, so a
 * later price change never rewrites an estimate. Archived positions are not
 * offered to the editor, and a foreign or missing position is the same 404.
 */
export async function insertPriceItemLine(
  userId: string,
  estimateId: string,
  sectionId: string,
  priceItemId: string,
): Promise<string | null> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return null;

  const [template] = await db
    .select({
      id: priceItem.id,
      name: priceItem.name,
      unit: priceItem.unit,
      priceMinor: priceItem.priceMinor,
    })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.id, priceItemId),
        eq(priceItem.userId, userId),
        isNull(priceItem.archivedAt),
      ),
    )
    .limit(1);

  if (!template) return null;

  const id = randomUUID();

  await db
    .insert(estimateItem)
    .values({
      id,
      sectionId,
      name: template.name,
      unit: template.unit,
      quantityMilli: 1_000,
      unitPriceMinor: template.priceMinor,
      priceItemId: template.id,
      position: await nextItemPosition(sectionId),
    })
    .run();

  return id;
}

export async function saveItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
  input: EstimateItemInput,
): Promise<boolean> {
  if (!(await findOwnedItem(userId, estimateId, sectionId, itemId))) {
    return false;
  }

  await db
    .update(estimateItem)
    .set({
      name: input.name,
      unit: input.unit,
      quantityMilli: input.quantityMilli,
      unitPriceMinor: input.unitPriceMinor,
    })
    .where(eq(estimateItem.id, itemId))
    .run();

  await touchEstimate(estimateId);

  return true;
}

export async function deleteItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
): Promise<boolean> {
  if (!(await findOwnedItem(userId, estimateId, sectionId, itemId))) {
    return false;
  }

  await db.delete(estimateItem).where(eq(estimateItem.id, itemId)).run();

  await touchEstimate(estimateId);

  return true;
}

/** Move a line one step and normalise the positions of its section. */
export async function moveItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
  direction: ReorderDirection,
): Promise<boolean> {
  if (!(await findOwnedItem(userId, estimateId, sectionId, itemId))) {
    return false;
  }

  const rows = await db
    .select({ id: estimateItem.id })
    .from(estimateItem)
    .where(eq(estimateItem.sectionId, sectionId))
    .orderBy(estimateItem.position, estimateItem.id);
  const index = rows.findIndex((row) => row.id === itemId);
  const target = direction === "up" ? index - 1 : index + 1;

  if (index < 0 || target < 0 || target >= rows.length) return true;

  const reordered = [...rows];
  [reordered[index], reordered[target]] = [
    reordered[target]!,
    reordered[index]!,
  ];

  db.transaction((tx) => {
    reordered.forEach((row, position) => {
      tx.update(estimateItem)
        .set({ position })
        .where(eq(estimateItem.id, row.id))
        .run();
    });
  });

  await touchEstimate(estimateId);

  return true;
}

/** Copy a line directly below the source. Null means unknown or foreign. */
export async function duplicateItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
): Promise<string | null> {
  const item = await findOwnedItem(userId, estimateId, sectionId, itemId);

  if (!item) return null;

  const rows = await db
    .select({ id: estimateItem.id })
    .from(estimateItem)
    .where(eq(estimateItem.sectionId, sectionId))
    .orderBy(estimateItem.position, estimateItem.id);
  const index = rows.findIndex((row) => row.id === itemId);
  const newId = randomUUID();
  const { id: _id, sectionId: _sectionId, ...copy } = item;

  db.transaction((tx) => {
    for (let position = rows.length - 1; position > index; position -= 1) {
      tx.update(estimateItem)
        .set({ position: position + 1 })
        .where(eq(estimateItem.id, rows[position]!.id))
        .run();
    }

    tx.insert(estimateItem)
      .values({
        ...copy,
        id: newId,
        sectionId,
        position: Math.max(0, index) + 1,
      })
      .run();
  });

  await touchEstimate(estimateId);

  return newId;
}

/**
 * Copy a whole estimate: document fields, sections, lines and the adjustment.
 * The copy gets a "(копия)" suffix so the list can tell the two apart; every
 * other document field is preserved. Null means unknown or foreign.
 */
export async function duplicateEstimate(
  userId: string,
  estimateId: string,
): Promise<string | null> {
  const [source] = await db
    .select()
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  if (!source) return null;

  // A copy is a new estimate: the free limit applies after ownership passes,
  // so a foreign or missing id stays an indistinguishable 404. The limit is
  // resolved outside the transaction; the count and the copy share one.
  const entitlements = await getEntitlements(userId);

  const sections = await db
    .select()
    .from(estimateSection)
    .where(eq(estimateSection.estimateId, estimateId))
    .orderBy(estimateSection.position, estimateSection.id);
  const sectionIds = sections.map((section) => section.id);
  const items =
    sectionIds.length === 0
      ? []
      : await db
          .select()
          .from(estimateItem)
          .where(inArray(estimateItem.sectionId, sectionIds))
          .orderBy(estimateItem.position, estimateItem.id);

  const copyId = randomUUID();
  const {
    id: _sourceId,
    createdAt: _sourceCreatedAt,
    updatedAt: _sourceUpdatedAt,
    ...sourceFields
  } = source;
  const sectionIdMap = new Map(
    sections.map((section) => [section.id, randomUUID()]),
  );

  db.transaction((tx) => {
    assertEstimateCreationAllowedInTransaction(
      tx,
      userId,
      entitlements.limits.estimates,
    );
    tx.insert(estimate)
      .values({
        ...sourceFields,
        id: copyId,
        title: `${source.title} (копия)`,
      })
      .run();

    for (const section of sections) {
      const { id, estimateId: _estimateId, ...sectionFields } = section;

      tx.insert(estimateSection)
        .values({
          ...sectionFields,
          id: sectionIdMap.get(id)!,
          estimateId: copyId,
        })
        .run();
    }

    for (const item of items) {
      const { id: _itemId, sectionId, ...itemFields } = item;
      const copiedSectionId = sectionIdMap.get(sectionId);

      if (!copiedSectionId) continue;

      tx.insert(estimateItem)
        .values({
          ...itemFields,
          id: randomUUID(),
          sectionId: copiedSectionId,
        })
        .run();
    }
  });

  return copyId;
}
