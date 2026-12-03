import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateRevision,
  estimateSection,
} from "../db/estimates-schema";
import { priceItem } from "../db/price-list-schema";
import { user } from "../db/schema";
import { getEstimateForUser, ownsEstimate } from "./estimates.server";
import {
  buildRevisionSnapshot,
  compareRevisionSnapshots,
  parseRevisionSnapshot,
  type EstimateRevisionComparison,
  type EstimateRevisionSnapshot,
  type RevisionKind,
} from "./revisions";

export type EstimateRevisionRow = typeof estimateRevision.$inferSelect;

export type EstimateRevisionEntry = {
  revision: EstimateRevisionRow;
  snapshot: EstimateRevisionSnapshot;
  authorName: string;
};

export type CreateRevisionOptions = {
  label?: string;
  /** manual by default; send and restore are used by the later flows. */
  kind?: RevisionKind;
};

type RevisionListRow = EstimateRevisionRow & { authorName: string };

function cleanLabel(label: string | undefined): string {
  return typeof label === "string" ? label.trim() : "";
}

function snapshotRow(row: RevisionListRow): EstimateRevisionEntry | null {
  const snapshot = parseRevisionSnapshot(row.snapshot);

  if (!snapshot) return null;

  const { authorName, ...revision } = row;

  return { revision, snapshot, authorName };
}

/**
 * Save the live document as a new immutable version. The snapshot is built
 * before the insert; the monotonic number is read and written inside the same
 * synchronous transaction, so two saves never share a number.
 *
 * Null means the estimate is missing or belongs to somebody else, exactly like
 * every other estimate mutation.
 */
export async function createEstimateRevision(
  userId: string,
  estimateId: string,
  options: CreateRevisionOptions = {},
): Promise<EstimateRevisionEntry | null> {
  const estimateDetail = await getEstimateForUser(userId, estimateId);

  if (!estimateDetail) return null;

  const capturedAt = new Date();
  const snapshot = buildRevisionSnapshot(estimateDetail, capturedAt);
  const [author] = await db
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  const authorName = author?.name ?? "";
  let created: EstimateRevisionEntry | null = null;

  db.transaction((tx) => {
    const [last] = tx
      .select({ number: estimateRevision.number })
      .from(estimateRevision)
      .where(eq(estimateRevision.estimateId, estimateId))
      .orderBy(desc(estimateRevision.number))
      .limit(1)
      .all();
    const number = (last?.number ?? 0) + 1;
    const revision: EstimateRevisionRow = {
      id: randomUUID(),
      estimateId,
      authorUserId: userId,
      number,
      label: cleanLabel(options.label),
      kind: options.kind ?? "manual",
      variant: snapshot.estimate.activeVariant,
      snapshot: JSON.stringify(snapshot),
      createdAt: capturedAt,
    };

    tx.insert(estimateRevision).values(revision).run();
    created = { revision, snapshot, authorName };
  });

  return created;
}

/**
 * The latest version row of one estimate, without an owner check. Callers
 * already hold the share link (public) or the estimate (owner); the row itself
 * carries no owner-facing data. Null means the estimate has no versions yet,
 * which is the case approval snapshots on the spot.
 */
export async function getLatestEstimateRevisionRow(
  estimateId: string,
): Promise<EstimateRevisionRow | null> {
  const [row] = await db
    .select()
    .from(estimateRevision)
    .where(eq(estimateRevision.estimateId, estimateId))
    .orderBy(desc(estimateRevision.number))
    .limit(1);

  return row ?? null;
}

/**
 * The versions of one estimate, newest first. Null means the estimate is
 * missing or foreign; an empty array is an owned estimate with no versions.
 */
export async function listEstimateRevisions(
  userId: string,
  estimateId: string,
): Promise<EstimateRevisionEntry[] | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const rows = await db
    .select({
      revision: estimateRevision,
      authorName: user.name,
    })
    .from(estimateRevision)
    .innerJoin(user, eq(estimateRevision.authorUserId, user.id))
    .where(eq(estimateRevision.estimateId, estimateId))
    .orderBy(desc(estimateRevision.number));

  return rows
    .map((row) => snapshotRow({ ...row.revision, authorName: row.authorName }))
    .filter((entry): entry is EstimateRevisionEntry => entry !== null);
}

/**
 * One version of one owned estimate. The join starts from the estimate owner,
 * so a foreign or missing revision is the same null and the route answers 404.
 * This is the API the approval record and the versioned PDF use to read a
 * snapshot without touching the live rows.
 */
export async function getEstimateRevisionForUser(
  userId: string,
  estimateId: string,
  revisionId: string,
): Promise<EstimateRevisionEntry | null> {
  const [row] = await db
    .select({
      revision: estimateRevision,
      authorName: user.name,
    })
    .from(estimateRevision)
    .innerJoin(estimate, eq(estimateRevision.estimateId, estimate.id))
    .innerJoin(user, eq(estimateRevision.authorUserId, user.id))
    .where(
      and(
        eq(estimateRevision.id, revisionId),
        eq(estimateRevision.estimateId, estimateId),
        eq(estimate.userId, userId),
      ),
    )
    .limit(1);

  return row
    ? snapshotRow({ ...row.revision, authorName: row.authorName })
    : null;
}

/**
 * One version by id, scoped to its author. This is the lookup an approval or an
 * act uses when the live estimate may already be gone: the snapshot outlives a
 * hard delete, so the referenced version is still readable.
 */
export async function getEstimateRevisionByIdForUser(
  userId: string,
  revisionId: string,
): Promise<EstimateRevisionEntry | null> {
  const [row] = await db
    .select({
      revision: estimateRevision,
      authorName: user.name,
    })
    .from(estimateRevision)
    .innerJoin(user, eq(estimateRevision.authorUserId, user.id))
    .where(
      and(
        eq(estimateRevision.id, revisionId),
        eq(estimateRevision.authorUserId, userId),
      ),
    )
    .limit(1);

  return row
    ? snapshotRow({ ...row.revision, authorName: row.authorName })
    : null;
}

/** Compare two owned versions; null when either is missing or foreign. */
export async function compareEstimateRevisions(
  userId: string,
  estimateId: string,
  beforeRevisionId: string,
  afterRevisionId: string,
): Promise<EstimateRevisionComparison | null> {
  const [before, after] = await Promise.all([
    getEstimateRevisionForUser(userId, estimateId, beforeRevisionId),
    getEstimateRevisionForUser(userId, estimateId, afterRevisionId),
  ]);

  if (!before || !after) return null;

  return compareRevisionSnapshots(before.snapshot, after.snapshot);
}

function parseDate(value: string | null): Date | null {
  if (!value) return null;

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Replace the live document with a snapshot and append a new version for the
 * result, all in one transaction. History is never rewritten: the chosen
 * version and every later one stay exactly as they were, and the current state
 * is preserved as the new version.
 *
 * Section and line ids are written back from the snapshot, so line identity
 * survives a restore and a later comparison still matches the same lines.
 * A deleted price-list position is unlinked rather than blocking the restore:
 * the line already carries its own name and price.
 */
export async function restoreEstimateRevision(
  userId: string,
  estimateId: string,
  revisionId: string,
  options: { label?: string } = {},
): Promise<EstimateRevisionEntry | null> {
  const source = await getEstimateRevisionForUser(
    userId,
    estimateId,
    revisionId,
  );

  if (!source) return null;

  const snapshot = source.snapshot;
  const priceRows = await db
    .select({ id: priceItem.id })
    .from(priceItem)
    .where(eq(priceItem.userId, userId));
  const priceIds = new Set(priceRows.map((row) => row.id));
  const itemIds = new Set(
    snapshot.sections.flatMap((section) =>
      section.items.map((item) => item.id),
    ),
  );
  const capturedAt = new Date();
  const label =
    cleanLabel(options.label) ||
    `Восстановление версии ${source.revision.number}`;
  let created: EstimateRevisionEntry | null = null;

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    const sectionRows = tx
      .select({ id: estimateSection.id })
      .from(estimateSection)
      .where(eq(estimateSection.estimateId, estimateId))
      .all();
    const sectionIds = sectionRows.map((row) => row.id);

    if (sectionIds.length > 0) {
      tx.delete(estimateItem)
        .where(inArray(estimateItem.sectionId, sectionIds))
        .run();
    }

    tx.delete(estimateSection)
      .where(eq(estimateSection.estimateId, estimateId))
      .run();

    // Pre-2.0 snapshots have no terms fields. Restoring one must not wipe the
    // overrides that were added later, so only present fields are written.
    const termsValues: Record<string, string | null> = {};

    for (const field of [
      "legalName",
      "inn",
      "ogrn",
      "bankName",
      "bankAccount",
      "bankBik",
      "bankCorrAccount",
      "termsIncluded",
      "termsExcluded",
      "termsDates",
      "termsPayment",
      "termsWarranty",
      "termsForceMajeure",
    ] as const) {
      if (snapshot.estimate[field] !== undefined) {
        termsValues[field] = snapshot.estimate[field] ?? null;
      }
    }

    tx.update(estimate)
      .set({
        title: snapshot.estimate.title,
        number: snapshot.estimate.number,
        documentDate: parseDate(snapshot.estimate.documentDate),
        validUntil: parseDate(snapshot.estimate.validUntil),
        clientName: snapshot.estimate.clientName,
        clientPhone: snapshot.estimate.clientPhone,
        objectName: snapshot.estimate.objectName,
        address: snapshot.estimate.address,
        note: snapshot.estimate.note,
        ...termsValues,
        adjustmentKind: snapshot.estimate.adjustmentKind,
        adjustmentBasisPoints:
          snapshot.estimate.adjustmentKind === "none"
            ? 0
            : snapshot.estimate.adjustmentBasisPoints,
        activeVariant: snapshot.estimate.activeVariant,
      })
      .where(eq(estimate.id, estimateId))
      .run();

    for (const section of snapshot.sections) {
      tx.insert(estimateSection)
        .values({
          id: section.id,
          estimateId,
          title: section.title,
          position: section.position,
        })
        .run();
    }

    // Parent links are written after every line exists, so the insert order
    // inside a snapshot cannot break the self-reference.
    for (const section of snapshot.sections) {
      for (const item of section.items) {
        tx.insert(estimateItem)
          .values({
            id: item.id,
            sectionId: section.id,
            name: item.name,
            unit: item.unit,
            quantityMilli: item.quantityMilli,
            unitPriceMinor: item.unitPriceMinor,
            priceItemId:
              item.priceItemId && priceIds.has(item.priceItemId)
                ? item.priceItemId
                : null,
            kind: item.kind,
            parentItemId: null,
            materialPriceItemId:
              item.materialPriceItemId && priceIds.has(item.materialPriceItemId)
                ? item.materialPriceItemId
                : null,
            normQuantityMilli: item.normQuantityMilli,
            wasteBasisPoints: item.wasteBasisPoints,
            costPriceMinor: item.costPriceMinor,
            clientVisible: item.clientVisible,
            variantGroup: item.variantGroup,
            position: item.position,
          })
          .run();
      }
    }

    for (const section of snapshot.sections) {
      for (const item of section.items) {
        if (!item.parentItemId || !itemIds.has(item.parentItemId)) continue;

        tx.update(estimateItem)
          .set({ parentItemId: item.parentItemId })
          .where(eq(estimateItem.id, item.id))
          .run();
      }
    }

    const [last] = tx
      .select({ number: estimateRevision.number })
      .from(estimateRevision)
      .where(eq(estimateRevision.estimateId, estimateId))
      .orderBy(desc(estimateRevision.number))
      .limit(1)
      .all();
    const number = (last?.number ?? 0) + 1;
    const restored: EstimateRevisionSnapshot = {
      ...snapshot,
      capturedAt: capturedAt.toISOString(),
    };
    const revision: EstimateRevisionRow = {
      id: randomUUID(),
      estimateId,
      authorUserId: userId,
      number,
      label,
      kind: "restore",
      variant: restored.estimate.activeVariant,
      snapshot: JSON.stringify(restored),
      createdAt: capturedAt,
    };

    tx.insert(estimateRevision).values(revision).run();
    created = { revision, snapshot: restored, authorName: source.authorName };
  });

  return created;
}
