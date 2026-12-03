import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { appLink } from "../auth/urls";
import { db } from "../db/db.server";
import { estimateApproval } from "../db/estimates-schema";
import { notificationEmailConfigured } from "../notifications/config.server";
import { emitNotification } from "../notifications/outbox.server";
import type { NotificationPayloads } from "../notifications/types";
import { formatRub } from "../utils/money";
import type { EstimateApprovalKind } from "./approval";
import { getEstimateForUser, ownsEstimate } from "./estimates.server";
import {
  createEstimateRevision,
  getLatestEstimateRevisionRow,
} from "./revisions.server";
import {
  parseRevisionSnapshot,
  type EstimateRevisionSnapshot,
} from "./revisions";
import { applyPublicEstimateStatus } from "./status.server";

/**
 * Approval evidence for one immutable version.
 *
 * The public route resolves the token, validates the form and calls this
 * module. Everything that proves the act is built here: the revision, the
 * timestamp, the observed IP and user agent, and the exact consent wording.
 * The browser cannot choose any of them.
 *
 * The revision rule is deliberately small: link the latest saved version, or
 * snapshot the live document first when the estimate has no versions yet. A
 * repeat approval of the same version returns the existing row, so a double
 * tap, a retried POST or a reload cannot create a second record.
 */

export type EstimateApprovalRow = typeof estimateApproval.$inferSelect;

export type RecordEstimateApprovalInput = {
  userId: string;
  estimateId: string;
  kind: EstimateApprovalKind;
  name: string;
  phone: string;
  email: string | null;
  comment: string;
  consentText: string;
  consentVersion: string;
  ipAddress: string | null;
  userAgent: string | null;
  /** The raw share token, only used to build the customer's PDF link. */
  shareToken: string;
};

export type RecordEstimateApprovalResult =
  | {
      ok: true;
      approval: EstimateApprovalRow;
      created: boolean;
      emailed: boolean;
    }
  | {
      ok: false;
      reason:
        | "not_found"
        | "invalid_transition"
        | "revision_failed"
        | "conflict";
    };

type LogEvent =
  | "approval.recorded"
  | "approval.repeat"
  | "approval.invalid_transition"
  | "approval.notification_failed"
  | "approval.email_failed";

function log(event: LogEvent, details: Record<string, unknown> = {}): void {
  // IDs and names only: no phone, email, IP or user agent in the log line.
  console.info(
    JSON.stringify({
      scope: "estimate-approval",
      event,
      at: new Date().toISOString(),
      ...details,
    }),
  );
}

async function existingApproval(
  userId: string,
  estimateId: string,
  revisionId: string,
): Promise<EstimateApprovalRow | null> {
  const [row] = await db
    .select()
    .from(estimateApproval)
    .where(
      and(
        eq(estimateApproval.userId, userId),
        eq(estimateApproval.estimateId, estimateId),
        eq(estimateApproval.revisionId, revisionId),
        eq(estimateApproval.kind, "approved"),
      ),
    )
    .limit(1);

  return row ?? null;
}

type NotificationForApproval =
  | {
      eventType: "estimate.approved";
      payload: NotificationPayloads["estimate.approved"];
    }
  | {
      eventType: "estimate.rejected";
      payload: NotificationPayloads["estimate.rejected"];
    }
  | {
      eventType: "estimate.question";
      payload: NotificationPayloads["estimate.question"];
    };

function notificationFor(
  kind: EstimateApprovalKind,
  input: RecordEstimateApprovalInput,
  estimateTitle: string,
  amountLabel: string,
  occurredAt: string,
): NotificationForApproval {
  const estimateUrl = appLink("/estimates/" + input.estimateId);

  switch (kind) {
    case "approved":
      return {
        eventType: "estimate.approved",
        payload: {
          estimateTitle,
          estimateUrl,
          amountLabel,
          clientName: input.name,
          occurredAt,
        },
      };
    case "rejected":
      return {
        eventType: "estimate.rejected",
        payload: {
          estimateTitle,
          estimateUrl,
          reason: input.comment,
          clientName: input.name,
          occurredAt,
        },
      };
    case "question":
      return {
        eventType: "estimate.question",
        payload: {
          estimateTitle,
          estimateUrl,
          comment: input.comment,
          clientName: input.name,
          occurredAt,
        },
      };
  }
}

async function notifyOwner(
  input: RecordEstimateApprovalInput,
  approvalId: string,
  estimateTitle: string,
  amountLabel: string,
  occurredAt: string,
): Promise<void> {
  const notification = notificationFor(
    input.kind,
    input,
    estimateTitle,
    amountLabel,
    occurredAt,
  );

  try {
    switch (notification.eventType) {
      case "estimate.approved":
        await emitNotification({
          userId: input.userId,
          eventType: "estimate.approved",
          objectId: approvalId,
          payload: notification.payload,
        });
        break;
      case "estimate.rejected":
        await emitNotification({
          userId: input.userId,
          eventType: "estimate.rejected",
          objectId: approvalId,
          payload: notification.payload,
        });
        break;
      case "estimate.question":
        await emitNotification({
          userId: input.userId,
          eventType: "estimate.question",
          objectId: approvalId,
          payload: notification.payload,
        });
        break;
    }
  } catch (error) {
    log("approval.notification_failed", {
      approvalId,
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
}

async function emailCustomerCopy(args: {
  input: RecordEstimateApprovalInput;
  approvalId: string;
  estimateTitle: string;
  amountLabel: string;
  snapshot: EstimateRevisionSnapshot | null;
  revisionId: string;
  revisionNumber: number;
  approvedAt: Date;
}): Promise<boolean> {
  const { input } = args;

  if (
    input.kind !== "approved" ||
    !input.email ||
    args.snapshot === null ||
    !notificationEmailConfigured()
  ) {
    return false;
  }

  try {
    // Loaded lazily: an approval without an address or a mailer never pulls
    // the PDF renderer into the request.
    const { sendApprovalCopyEmail } = await import("./approval-email.server");

    await sendApprovalCopyEmail({
      userId: input.userId,
      approvalId: args.approvalId,
      estimateId: input.estimateId,
      estimateTitle: args.estimateTitle,
      amountLabel: args.amountLabel,
      customerName: input.name,
      customerEmail: input.email,
      revisionId: args.revisionId,
      revisionNumber: args.revisionNumber,
      snapshot: args.snapshot,
      shareToken: input.shareToken,
      approvedAt: args.approvedAt,
    });

    return true;
  } catch (error) {
    // Email is a courtesy: the evidence and the status stay even if the
    // provider or the attachment upload is down.
    log("approval.email_failed", {
      approvalId: args.approvalId,
      reason: error instanceof Error ? error.name : "unknown",
    });

    return false;
  }
}

/**
 * Record one customer action. Unknown or foreign estimates are not found;
 * an invalid status transition writes no evidence and answers with the named
 * reason the route turns into a clear message.
 */
export async function recordEstimateApproval(
  input: RecordEstimateApprovalInput,
): Promise<RecordEstimateApprovalResult> {
  const estimate = await getEstimateForUser(input.userId, input.estimateId);

  if (!estimate) return { ok: false, reason: "not_found" };

  // Evidence ties one version to one offer. A saved version whose active
  // variant differs from the document now would prove a sum the customer is
  // not looking at, so the live document is snapshotted again first.
  let revision = await getLatestEstimateRevisionRow(input.estimateId);
  let snapshot: EstimateRevisionSnapshot | null = revision
    ? parseRevisionSnapshot(revision.snapshot)
    : null;
  const revisionMatchesVariant =
    revision !== null &&
    snapshot !== null &&
    snapshot.estimate.activeVariant === estimate.activeVariant;

  if (!revisionMatchesVariant) {
    const created = await createEstimateRevision(
      input.userId,
      input.estimateId,
      { kind: "approval", label: "Согласование" },
    );

    if (!created) return { ok: false, reason: "revision_failed" };

    revision = created.revision;
    snapshot = created.snapshot;
  }

  // The branch above always supplies a version; the guard keeps the evidence
  // code below legible to TypeScript without a non-null assertion.
  if (!revision) return { ok: false, reason: "revision_failed" };

  if (input.kind === "approved") {
    const existing = await existingApproval(
      input.userId,
      input.estimateId,
      revision.id,
    );

    if (existing) {
      log("approval.repeat", {
        approvalId: existing.id,
        estimateId: input.estimateId,
        revisionId: revision.id,
      });

      return {
        ok: true,
        approval: existing,
        created: false,
        emailed: false,
      };
    }
  }

  const now = new Date();
  const approval: EstimateApprovalRow = {
    id: randomUUID(),
    estimateId: input.estimateId,
    userId: input.userId,
    revisionId: revision.id,
    revisionNumber: revision.number,
    variant: estimate.activeVariant,
    kind: input.kind,
    name: input.name,
    phone: input.phone,
    email: input.email,
    comment: input.comment,
    consentText: input.consentText,
    consentVersion: input.consentVersion,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    approvedAt: input.kind === "approved" ? now : null,
    rejectedAt: input.kind === "rejected" ? now : null,
    createdAt: now,
  };
  const inserted = await db
    .insert(estimateApproval)
    .values(approval)
    .onConflictDoNothing()
    .run();

  if (inserted.changes === 0) {
    const existing = await existingApproval(
      input.userId,
      input.estimateId,
      revision.id,
    );

    if (existing) {
      return {
        ok: true,
        approval: existing,
        created: false,
        emailed: false,
      };
    }

    return { ok: false, reason: "conflict" };
  }

  let moved = true;

  if (input.kind === "approved") {
    moved = (await applyPublicEstimateStatus(input.estimateId, "approve"))
      .applied;
  } else if (input.kind === "rejected") {
    moved = (
      await applyPublicEstimateStatus(input.estimateId, "reject", {
        reason: input.comment,
      })
    ).applied;
  }

  if (!moved) {
    await db
      .delete(estimateApproval)
      .where(eq(estimateApproval.id, approval.id))
      .run();

    log("approval.invalid_transition", {
      approvalId: approval.id,
      estimateId: input.estimateId,
    });

    return { ok: false, reason: "invalid_transition" };
  }

  log("approval.recorded", {
    approvalId: approval.id,
    estimateId: input.estimateId,
    revisionId: revision.id,
    kind: input.kind,
  });

  await notifyOwner(
    input,
    approval.id,
    estimate.title,
    formatRub(estimate.totalMinor),
    now.toISOString(),
  );

  const emailed = await emailCustomerCopy({
    input,
    approvalId: approval.id,
    estimateTitle: estimate.title,
    amountLabel: formatRub(estimate.totalMinor),
    snapshot,
    revisionId: revision.id,
    revisionNumber: revision.number,
    approvedAt: now,
  });

  return { ok: true, approval, created: true, emailed };
}

/** Every record of one owned estimate, newest first. Null means not owned. */
export async function listEstimateApprovals(
  userId: string,
  estimateId: string,
): Promise<EstimateApprovalRow[] | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  return db
    .select()
    .from(estimateApproval)
    .where(
      and(
        eq(estimateApproval.userId, userId),
        eq(estimateApproval.estimateId, estimateId),
      ),
    )
    .orderBy(desc(estimateApproval.createdAt));
}

/** The most recent approval of any version, or null. */
export async function getLatestApprovedApproval(
  userId: string,
  estimateId: string,
): Promise<EstimateApprovalRow | null> {
  const [row] = await db
    .select()
    .from(estimateApproval)
    .where(
      and(
        eq(estimateApproval.userId, userId),
        eq(estimateApproval.estimateId, estimateId),
        eq(estimateApproval.kind, "approved"),
      ),
    )
    .orderBy(desc(estimateApproval.approvedAt))
    .limit(1);

  return row ?? null;
}

/** The approval of exactly this version, or null when another version was approved. */
export async function getApprovedApprovalForRevision(
  userId: string,
  estimateId: string,
  revisionId: string,
): Promise<EstimateApprovalRow | null> {
  const [row] = await db
    .select()
    .from(estimateApproval)
    .where(
      and(
        eq(estimateApproval.userId, userId),
        eq(estimateApproval.estimateId, estimateId),
        eq(estimateApproval.revisionId, revisionId),
        eq(estimateApproval.kind, "approved"),
      ),
    )
    .limit(1);

  return row ?? null;
}
