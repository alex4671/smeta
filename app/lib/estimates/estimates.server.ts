import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { computeEstimate, type EstimateSectionInput } from "./totals";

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

export type EstimateDetail = EstimateSummary & {
  sections: EstimateSection[];
};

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

function withTotals(sections: readonly SectionWithItems[]): {
  sections: EstimateSection[];
  totalMinor: number;
} {
  const totals = computeEstimate(
    sections.map<EstimateSectionInput>((section) => ({
      items: section.items.map((item) => ({
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
      })),
    })),
  );

  return {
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
    const totals = withTotals(sections);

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
  const totals = withTotals(sections);

  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sectionCount: sections.length,
    totalMinor: totals.totalMinor,
    sections: totals.sections,
  };
}

/** Create a blank estimate and return its identifier for the redirect. */
export async function createEstimate(
  userId: string,
  title = "Новая смета",
): Promise<string> {
  const id = randomUUID();

  await db.insert(estimate).values({ id, userId, title }).run();

  return id;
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
