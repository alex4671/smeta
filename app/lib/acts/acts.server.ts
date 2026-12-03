import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { db } from "../db/db.server";
import { estimateAct } from "../db/acts-schema";
import { estimate } from "../db/estimates-schema";
import { getLatestApprovedApproval } from "../estimates/approval.server";
import {
  getEstimateForUser,
  type EstimateDetail,
} from "../estimates/estimates.server";
import type { PdfEstimateSource } from "../estimates/pdf-view";
import {
  parseRevisionSnapshot,
  revisionSnapshotToPdfSource,
  type EstimateRevisionSnapshot,
} from "../estimates/revisions";
import {
  createEstimateRevision,
  getEstimateRevisionForUser,
  getLatestEstimateRevisionRow,
} from "../estimates/revisions.server";
import {
  getActiveShareLink,
  issueShareLink,
} from "../estimates/share-token.server";
import { getProfileForUser } from "../profile/profile.server";
import {
  actDocumentTotalMinor,
  actProgressEntry,
  actSnapshotLines,
  buildActDocumentLines,
  buildActSnapshot,
  closedQuantities,
  computeActProgress,
  computeActTotals,
  findDuplicateAct,
  formatActNumber,
  nextActSequence,
  parseActSnapshot,
  type ActDocumentSource,
  type ActIssueInput,
  type ActProgress,
  type ActSnapshot,
  type ActSnapshotLine,
} from "./act";
import { lineTotalMinor } from "../estimates/totals";
import { formatQuantityMilli } from "../utils/quantity";

export type ActRow = typeof estimateAct.$inferSelect;

export type ActBasis = {
  /** Null only when the live document is the basis and no version exists yet. */
  revisionId: string | null;
  revisionNumber: number | null;
  source: ActDocumentSource;
  document: PdfEstimateSource;
};

export type ActIssueResult =
  | { ok: true; act: ActRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "duplicate"; duplicate: ActRow }
  | { ok: false; reason: "invalid"; message: string };

export type ActBasisView = {
  revisionId: string | null;
  revisionNumber: number | null;
  documentTotalMinor: number;
  adjustmentLabel: string | null;
  progress: ActProgress;
  lines: ActProgress["lines"];
  acts: ActRow[];
};

function adjustmentFromSnapshot(
  snapshot: EstimateRevisionSnapshot,
): ActDocumentSource["adjustment"] {
  return {
    kind: snapshot.estimate.adjustmentKind,
    basisPoints:
      snapshot.estimate.adjustmentKind === "none"
        ? 0
        : snapshot.estimate.adjustmentBasisPoints,
  };
}

function sourceFromSnapshot(
  snapshot: EstimateRevisionSnapshot,
): ActDocumentSource {
  return {
    adjustment: adjustmentFromSnapshot(snapshot),
    activeVariant: snapshot.estimate.activeVariant,
    sections: snapshot.sections,
  };
}

function sourceFromDetail(detail: EstimateDetail): ActDocumentSource {
  return {
    adjustment: detail.adjustment,
    activeVariant: detail.activeVariant,
    sections: detail.sections,
  };
}

/**
 * The version an act is performed against: the version the customer approved,
 * otherwise the latest saved version, otherwise the live document. Only a
 * write creates the missing snapshot, so opening the editor never adds rows.
 */
async function resolveActBasis(
  userId: string,
  estimateId: string,
  detail: EstimateDetail,
  createIfMissing: boolean,
): Promise<ActBasis> {
  const approved = await getLatestApprovedApproval(userId, estimateId);
  let snapshot: EstimateRevisionSnapshot | null = null;
  let revisionId: string | null = null;
  let revisionNumber: number | null = null;

  if (approved) {
    const entry = await getEstimateRevisionForUser(
      userId,
      estimateId,
      approved.revisionId,
    );

    if (entry) {
      snapshot = entry.snapshot;
      revisionId = entry.revision.id;
      revisionNumber = entry.revision.number;
    }
  }

  if (!snapshot) {
    const latest = await getLatestEstimateRevisionRow(estimateId);

    if (latest) {
      const parsed = parseRevisionSnapshot(latest.snapshot);

      if (parsed) {
        snapshot = parsed;
        revisionId = latest.id;
        revisionNumber = latest.number;
      }
    }
  }

  if (!snapshot && createIfMissing) {
    const created = await createEstimateRevision(userId, estimateId, {
      label: "Версия для акта",
      kind: "manual",
    });

    if (created) {
      snapshot = created.snapshot;
      revisionId = created.revision.id;
      revisionNumber = created.revision.number;
    }
  }

  if (!snapshot) {
    return {
      revisionId: null,
      revisionNumber: null,
      source: sourceFromDetail(detail),
      document: detail,
    };
  }

  return {
    revisionId,
    revisionNumber,
    source: sourceFromSnapshot(snapshot),
    document: revisionSnapshotToPdfSource(snapshot),
  };
}

export async function listActs(
  userId: string,
  estimateId: string,
): Promise<ActRow[]> {
  return db
    .select()
    .from(estimateAct)
    .where(
      and(
        eq(estimateAct.userId, userId),
        eq(estimateAct.estimateId, estimateId),
      ),
    )
    .orderBy(
      desc(estimateAct.documentDate),
      desc(estimateAct.createdAt),
      desc(estimateAct.number),
    );
}

export async function getActForUser(
  userId: string,
  estimateId: string,
  actId: string,
): Promise<ActRow | null> {
  const [row] = await db
    .select()
    .from(estimateAct)
    .where(
      and(
        eq(estimateAct.id, actId),
        eq(estimateAct.estimateId, estimateId),
        eq(estimateAct.userId, userId),
      ),
    )
    .limit(1);

  return row ?? null;
}

/**
 * One act behind a share link. The caller already resolved the link to the
 * estimate, so a foreign or missing act is the same null.
 */
export async function getActForEstimate(
  estimateId: string,
  actId: string,
): Promise<ActRow | null> {
  const [row] = await db
    .select()
    .from(estimateAct)
    .where(
      and(eq(estimateAct.id, actId), eq(estimateAct.estimateId, estimateId)),
    )
    .limit(1);

  return row ?? null;
}

export async function listActsForEstimate(
  estimateId: string,
): Promise<ActRow[]> {
  return db
    .select()
    .from(estimateAct)
    .where(eq(estimateAct.estimateId, estimateId))
    .orderBy(
      desc(estimateAct.documentDate),
      desc(estimateAct.createdAt),
      desc(estimateAct.number),
    );
}

function snapshotsOf(rows: readonly ActRow[]): ActSnapshot[] {
  return rows
    .map((row) => parseActSnapshot(row.snapshot))
    .filter((snapshot): snapshot is ActSnapshot => snapshot !== null);
}

function progressOf(
  source: ActDocumentSource,
  snapshots: readonly ActSnapshot[],
): ActProgress {
  return computeActProgress(source, snapshots.map(actProgressEntry));
}

export function actProgress(
  source: ActDocumentSource,
  rows: readonly ActRow[],
): ActProgress {
  return progressOf(source, snapshotsOf(rows));
}

/** The editor panel's read: the basis lines, their remaining volume and acts. */
export async function getActBasis(
  userId: string,
  estimateId: string,
): Promise<ActBasisView | null> {
  const detail = await getEstimateForUser(userId, estimateId);

  if (!detail) return null;

  const basis = await resolveActBasis(userId, estimateId, detail, false);
  const acts = await listActs(userId, estimateId);
  const progress = progressOf(basis.source, snapshotsOf(acts));
  const adjustmentLabel =
    basis.source.adjustment.kind === "none"
      ? null
      : basis.source.adjustment.kind === "discount"
        ? "Скидка"
        : "Наценка";

  return {
    revisionId: basis.revisionId,
    revisionNumber: basis.revisionNumber,
    documentTotalMinor: progress.documentTotalMinor,
    adjustmentLabel,
    progress,
    lines: progress.lines,
    acts,
  };
}

/**
 * Issue one act. The write is a single document: the basis version, the fact
 * quantities, the amounts and the cumulative percentage are copied into the
 * snapshot. The estimate and the revision are only read.
 *
 * A foreign estimate is `not_found`. A repeated period is `duplicate` until
 * the owner confirms it explicitly; the warning never writes by itself.
 */
export async function issueAct(
  userId: string,
  estimateId: string,
  input: ActIssueInput,
): Promise<ActIssueResult> {
  const detail = await getEstimateForUser(userId, estimateId);

  if (!detail) return { ok: false, reason: "not_found" };

  const basis = await resolveActBasis(userId, estimateId, detail, true);
  const existingRows = await listActs(userId, estimateId);
  const duplicate = findDuplicateAct(
    existingRows,
    input.periodStart,
    input.periodEnd,
  );

  if (duplicate && !input.confirmDuplicate) {
    return { ok: false, reason: "duplicate", duplicate };
  }

  const existingSnapshots = snapshotsOf(existingRows);
  const closed = closedQuantities(
    existingSnapshots.map((snapshot) => ({
      lines: actSnapshotLines(snapshot),
    })),
  );
  const documentLines = buildActDocumentLines(basis.source);
  const plannedById = new Map(documentLines.map((line) => [line.lineId, line]));
  const selected: ActSnapshotLine[] = [];

  for (const requested of input.lines) {
    const planned = plannedById.get(requested.lineId);

    if (!planned) {
      return {
        ok: false,
        reason: "invalid",
        message:
          "Позиция не найдена в выбранной версии сметы. Обновите страницу и выберите позиции снова.",
      };
    }

    const remaining = Math.max(
      0,
      planned.plannedQuantityMilli - (closed.get(planned.lineId) ?? 0),
    );

    if (requested.quantityMilli > remaining) {
      return {
        ok: false,
        reason: "invalid",
        message:
          "По позиции «" +
          planned.name +
          "» осталось " +
          formatQuantityMilli(remaining) +
          " " +
          planned.unit +
          " — больше закрыть нельзя.",
      };
    }

    selected.push({
      lineId: planned.lineId,
      sectionTitle: planned.sectionTitle,
      name: planned.name,
      unit: planned.unit,
      plannedQuantityMilli: planned.plannedQuantityMilli,
      quantityMilli: requested.quantityMilli,
      unitPriceMinor: planned.unitPriceMinor,
      amountMinor: lineTotalMinor(
        requested.quantityMilli,
        planned.unitPriceMinor,
      ),
    });
  }

  const totals = computeActTotals(selected, basis.source.adjustment);
  const progress = computeActProgress(basis.source, [
    ...existingSnapshots.map(actProgressEntry),
    {
      lines: selected.map((line) => ({
        lineId: line.lineId,
        quantityMilli: line.quantityMilli,
      })),
      totals: { totalMinor: totals.totalMinor },
    },
  ]);
  const documentTotalMinor = actDocumentTotalMinor(basis.source, documentLines);
  const profile = await getProfileForUser(userId);
  const snapshot = buildActSnapshot({
    source: basis.source,
    document: basis.document,
    profile,
    revisionNumber: basis.revisionNumber ?? 1,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    lines: selected,
    totals,
    documentTotalMinor,
    percentBasisPoints: progress.percentBasisPoints,
  });
  const documentDate = new Date(
    Date.UTC(
      new Date().getUTCFullYear(),
      new Date().getUTCMonth(),
      new Date().getUTCDate(),
    ),
  );
  const id = randomUUID();
  let inserted = false;

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;
    if (!basis.revisionId) return;

    const numbers = tx
      .select({ number: estimateAct.number })
      .from(estimateAct)
      .where(eq(estimateAct.userId, userId))
      .all();
    const number = formatActNumber(
      nextActSequence(
        numbers.map((row) => row.number),
        documentDate,
      ),
      documentDate,
    );

    tx.insert(estimateAct)
      .values({
        id,
        userId,
        estimateId,
        revisionId: basis.revisionId,
        revisionNumber: basis.revisionNumber ?? 1,
        number,
        documentDate,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        amountMinor: totals.totalMinor,
        percentBasisPoints: progress.percentBasisPoints,
        snapshot: JSON.stringify(snapshot),
      })
      .run();

    inserted = true;
  });

  if (!inserted) return { ok: false, reason: "not_found" };

  const created = await getActForUser(userId, estimateId, id);

  if (!created) return { ok: false, reason: "not_found" };

  // The customer already has the estimate page; a fresh estimate gets its
  // stable signed link here so the act's QR and the progress are reachable.
  if (!(await getActiveShareLink(estimateId))) {
    await issueShareLink(userId, estimateId);
  }

  return { ok: true, act: created };
}

/** The public page's progress, derived from every act of the estimate. */
export async function getPublicActProgress(
  estimateId: string,
  source: ActDocumentSource,
): Promise<{ progress: ActProgress; acts: ActRow[] }> {
  const acts = await listActsForEstimate(estimateId);

  return { progress: progressOf(source, snapshotsOf(acts)), acts };
}
