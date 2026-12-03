import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  isNotNull,
  or,
  sql,
} from "drizzle-orm";

import { appLink } from "../auth/urls";
import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
  shareLink,
  shareView,
} from "../db/estimates-schema";
import { estimatePayment } from "../db/payments-schema";
import { salesFollowUp } from "../db/sales-schema";
import {
  normalizeEstimateStatus,
  type EstimateStatus,
} from "../estimates/status";
import { signShareToken } from "../estimates/share-link";
import { estimateTotalSql } from "../estimates/total-sql";
import { listPaymentTotalsByEstimate } from "../payments/payments.server";
import { getProfileForUser } from "../profile/profile.server";
import { formatRub } from "../utils/money";
import {
  buildFollowUpMessage,
  decideFollowUp,
  FOLLOW_UP_MAX_REMINDERS,
  FOLLOW_UP_MESSAGE_MAX,
  suggestedFollowUpChannel,
  type FollowUpChannel,
  type FollowUpDecision,
  type FollowUpSource,
} from "./follow-up";

/**
 * Server reads for the sales follow-up assistant.
 *
 * The panel is built from the estimate, its own open events and payment rows.
 * The assistant never sends a message itself: the owner copies or opens the
 * text in a messenger and then confirms that it was sent, which writes one
 * row. Eligibility and the reminder budget are derived, so a page reload or a
 * race cannot create a reminder the rules would reject.
 */

type CandidateRow = {
  id: string;
  title: string;
  number: string | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  status: string;
  viewedAt: Date | null;
  totalMinor: number;
};

type ViewStat = {
  count: number;
  lastViewedAt: Date | null;
};

type HistoryRow = {
  kind: string;
  createdAt: Date;
};

export type SalesFollowUpItem = {
  estimateId: string;
  title: string;
  number: string | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  status: EstimateStatus;
  amountMinor: number;
  amountLabel: string;
  viewCount: number;
  lastViewedAt: Date;
  sentCount: number;
  reminderNumber: number;
  maxReminders: number;
  contractorName: string | null;
  message: string;
  suggestedChannel: FollowUpChannel;
  /** Null when the estimate has no live share link the owner can resend. */
  shareUrl: string | null;
};

export type FollowUpContext = {
  item: SalesFollowUpItem;
  decision: FollowUpDecision;
};

type Stats = {
  views: Map<string, ViewStat>;
  history: Map<string, HistoryRow[]>;
  payments: Map<string, number>;
  links: Map<string, string>;
  contractorName: string | null;
};

function safeNumber(value: unknown): number {
  const amount = Number(value ?? 0);

  return Number.isSafeInteger(amount) ? amount : 0;
}

async function loadCandidateRows(
  userId: string,
  estimateId: string | null,
): Promise<CandidateRow[]> {
  const where = [
    eq(estimate.userId, userId),
    ...(estimateId === null
      ? [
          inArray(estimate.status, ["sent", "viewed"]),
          isNotNull(estimate.viewedAt),
        ]
      : [eq(estimate.id, estimateId)]),
  ];
  const rows = await db
    .select({
      id: estimate.id,
      title: estimate.title,
      number: estimate.number,
      clientName: estimate.clientName,
      clientPhone: estimate.clientPhone,
      objectName: estimate.objectName,
      status: estimate.status,
      viewedAt: estimate.viewedAt,
      totalMinor: estimateTotalSql,
    })
    .from(estimate)
    .leftJoin(estimateSection, eq(estimateSection.estimateId, estimate.id))
    .leftJoin(estimateItem, eq(estimateItem.sectionId, estimateSection.id))
    .where(and(...where))
    .groupBy(estimate.id)
    .orderBy(asc(estimate.viewedAt), asc(estimate.id));

  return rows.map((row) => ({
    ...row,
    totalMinor: safeNumber(row.totalMinor),
  }));
}

async function loadStats(
  userId: string,
  estimateIds: readonly string[],
  now: Date,
): Promise<Stats> {
  if (estimateIds.length === 0) {
    return {
      views: new Map(),
      history: new Map(),
      payments: new Map(),
      links: new Map(),
      contractorName: null,
    };
  }

  const [viewRows, historyRows, payments, linkRows, profile] =
    await Promise.all([
      db
        .select({
          estimateId: shareView.estimateId,
          count: sql<number>`count(*)`,
          lastViewedAt: sql<number | null>`max(${shareView.viewedAt})`,
        })
        .from(shareView)
        .where(inArray(shareView.estimateId, [...estimateIds]))
        .groupBy(shareView.estimateId),
      db
        .select({
          estimateId: salesFollowUp.estimateId,
          kind: salesFollowUp.kind,
          createdAt: salesFollowUp.createdAt,
        })
        .from(salesFollowUp)
        .where(
          and(
            eq(salesFollowUp.userId, userId),
            inArray(salesFollowUp.estimateId, [...estimateIds]),
          ),
        )
        .orderBy(asc(salesFollowUp.createdAt)),
      listPaymentTotalsByEstimate(userId),
      db
        .select({
          estimateId: shareLink.estimateId,
          id: shareLink.id,
          tokenFormat: shareLink.tokenFormat,
        })
        .from(shareLink)
        .where(
          and(
            inArray(shareLink.estimateId, [...estimateIds]),
            isNull(shareLink.revokedAt),
            or(isNull(shareLink.expiresAt), gt(shareLink.expiresAt, now)),
          ),
        ),
      getProfileForUser(userId),
    ]);

  const views = new Map<string, ViewStat>();

  for (const row of viewRows) {
    const last = row.lastViewedAt === null ? null : new Date(row.lastViewedAt);
    views.set(row.estimateId, {
      count: safeNumber(row.count),
      lastViewedAt: last,
    });
  }

  const history = new Map<string, HistoryRow[]>();

  for (const row of historyRows) {
    const list = history.get(row.estimateId) ?? [];
    list.push({ kind: row.kind, createdAt: row.createdAt });
    history.set(row.estimateId, list);
  }

  const links = new Map<string, string>();

  for (const row of linkRows) {
    if (row.tokenFormat === "signed") {
      links.set(row.estimateId, signShareToken(row.id));
    }
  }

  return {
    views,
    history,
    payments,
    links,
    contractorName: profile?.displayName?.trim() || null,
  };
}

function buildContext(
  row: CandidateRow,
  stats: Stats,
  now: Date,
): FollowUpContext {
  const view = stats.views.get(row.id);
  const history = stats.history.get(row.id) ?? [];
  // The history query is ordered by createdAt, so these lists are already
  // chronological and the last entry is the newest.
  const sentAt = history
    .filter((entry) => entry.kind === "sent")
    .map((entry) => entry.createdAt);
  const dismissedAt =
    history
      .filter((entry) => entry.kind === "dismissed")
      .map((entry) => entry.createdAt)
      .at(-1) ?? null;
  const lastViewedAt = view?.lastViewedAt ?? row.viewedAt;
  const receivedMinor = stats.payments.get(row.id) ?? 0;
  const decision = decideFollowUp({
    status: normalizeEstimateStatus(row.status),
    viewedAt: row.viewedAt,
    lastViewedAt,
    receivedMinor,
    sentAt,
    dismissedAt,
    now,
  });
  const token = stats.links.get(row.id);
  const shareUrl = token ? appLink("/s/" + token) : null;
  const amountLabel = formatRub(row.totalMinor);
  const message = buildFollowUpMessage({
    clientName: row.clientName,
    estimateTitle: row.title,
    objectName: row.objectName,
    amountLabel,
    contractorName: stats.contractorName,
    link: shareUrl,
  });

  return {
    decision,
    item: {
      estimateId: row.id,
      title: row.title,
      number: row.number,
      clientName: row.clientName,
      clientPhone: row.clientPhone,
      objectName: row.objectName,
      status: normalizeEstimateStatus(row.status),
      amountMinor: row.totalMinor,
      amountLabel,
      viewCount: view?.count ?? 0,
      lastViewedAt: lastViewedAt ?? row.viewedAt ?? now,
      sentCount: sentAt.length,
      reminderNumber: decision.eligible
        ? decision.reminderNumber
        : sentAt.length + 1,
      maxReminders: FOLLOW_UP_MAX_REMINDERS,
      contractorName: stats.contractorName,
      message,
      suggestedChannel: suggestedFollowUpChannel(row.clientPhone),
      shareUrl,
    },
  };
}

/** Every viewed estimate that deserves a nudge right now, oldest first. */
export async function listSalesFollowUps(
  userId: string,
  now: Date = new Date(),
): Promise<SalesFollowUpItem[]> {
  const rows = await loadCandidateRows(userId, null);

  if (rows.length === 0) return [];

  const stats = await loadStats(
    userId,
    rows.map((row) => row.id),
    now,
  );
  const items: SalesFollowUpItem[] = [];

  for (const row of rows) {
    const context = buildContext(row, stats, now);

    if (context.decision.eligible) items.push(context.item);
  }

  return items;
}

/**
 * One estimate with its decision, including excluded ones. The editor and the
 * action use this to tell "already approved" or "no reminders left" apart from
 * a missing estimate.
 */
export async function getFollowUpContext(
  userId: string,
  estimateId: string,
  now: Date = new Date(),
): Promise<FollowUpContext | null> {
  const [row] = await loadCandidateRows(userId, estimateId);

  if (!row) return null;

  const stats = await loadStats(userId, [estimateId], now);

  return buildContext(row, stats, now);
}

export type RecordFollowUpInput = {
  userId: string;
  estimateId: string;
  kind: "sent" | "dismissed";
  channel: FollowUpChannel;
  message: string;
  source: FollowUpSource;
  requestId: string;
  now?: Date;
};

export type RecordFollowUpResult =
  | {
      ok: true;
      id: string;
      duplicate: boolean;
      reminderNumber: number;
    }
  | {
      ok: false;
      reason: "not_found" | "not_eligible" | "invalid" | "limit" | "cooldown";
      nextEligibleAt?: Date;
    };

/**
 * Record one owner action. A repeated request id returns the existing row
 * without a second reminder; a new send is re-checked inside the transaction,
 * so two tabs cannot both squeeze past the cooldown or the three-reminder cap.
 */
export async function recordFollowUpAction(
  input: RecordFollowUpInput,
): Promise<RecordFollowUpResult> {
  const now = input.now ?? new Date();
  const message = input.message.trim().slice(0, FOLLOW_UP_MESSAGE_MAX);

  if (
    input.requestId.length < 8 ||
    input.requestId.length > 100 ||
    (input.kind === "sent" && message.length === 0)
  ) {
    return { ok: false, reason: "invalid" };
  }

  let outcome: RecordFollowUpResult = { ok: false, reason: "invalid" };

  db.transaction((tx) => {
    const [existing] = tx
      .select({
        id: salesFollowUp.id,
        userId: salesFollowUp.userId,
        estimateId: salesFollowUp.estimateId,
        kind: salesFollowUp.kind,
      })
      .from(salesFollowUp)
      .where(eq(salesFollowUp.requestId, input.requestId))
      .limit(1)
      .all();

    if (existing) {
      if (
        existing.userId !== input.userId ||
        existing.estimateId !== input.estimateId ||
        existing.kind !== input.kind
      ) {
        outcome = { ok: false, reason: "invalid" };
        return;
      }

      const [sent] = tx
        .select({ value: count() })
        .from(salesFollowUp)
        .where(
          and(
            eq(salesFollowUp.userId, input.userId),
            eq(salesFollowUp.estimateId, input.estimateId),
            eq(salesFollowUp.kind, "sent"),
          ),
        )
        .all();

      outcome = {
        ok: true,
        id: existing.id,
        duplicate: true,
        reminderNumber: Number(sent?.value ?? 0),
      };
      return;
    }

    const [owned] = tx
      .select({
        status: estimate.status,
        viewedAt: estimate.viewedAt,
      })
      .from(estimate)
      .where(
        and(
          eq(estimate.id, input.estimateId),
          eq(estimate.userId, input.userId),
        ),
      )
      .limit(1)
      .all();

    if (!owned) {
      outcome = { ok: false, reason: "not_found" };
      return;
    }

    const history = tx
      .select({
        kind: salesFollowUp.kind,
        createdAt: salesFollowUp.createdAt,
      })
      .from(salesFollowUp)
      .where(
        and(
          eq(salesFollowUp.userId, input.userId),
          eq(salesFollowUp.estimateId, input.estimateId),
        ),
      )
      .orderBy(asc(salesFollowUp.createdAt))
      .all();

    if (input.kind === "sent") {
      const [view] = tx
        .select({
          lastViewedAt: sql<number | null>`max(${shareView.viewedAt})`,
        })
        .from(shareView)
        .where(eq(shareView.estimateId, input.estimateId))
        .all();
      const [paid] = tx
        .select({
          amount: sql<number>`coalesce(sum(case when ${estimatePayment.status} = 'succeeded' then max(0, ${estimatePayment.amountMinor} - ${estimatePayment.refundedMinor}) else 0 end), 0)`,
        })
        .from(estimatePayment)
        .where(
          and(
            eq(estimatePayment.userId, input.userId),
            eq(estimatePayment.estimateId, input.estimateId),
          ),
        )
        .all();
      const sentAt = history
        .filter((entry) => entry.kind === "sent")
        .map((entry) => entry.createdAt);
      const dismissedAt =
        history
          .filter((entry) => entry.kind === "dismissed")
          .map((entry) => entry.createdAt)
          .at(-1) ?? null;
      const decision = decideFollowUp({
        status: normalizeEstimateStatus(owned.status),
        viewedAt: owned.viewedAt,
        lastViewedAt:
          view?.lastViewedAt === null || view?.lastViewedAt === undefined
            ? owned.viewedAt
            : new Date(view.lastViewedAt),
        receivedMinor: safeNumber(paid?.amount),
        sentAt,
        dismissedAt,
        now,
      });

      if (!decision.eligible) {
        outcome =
          decision.reason === "limit" || decision.reason === "cooldown"
            ? {
                ok: false,
                reason: decision.reason,
                nextEligibleAt: decision.nextEligibleAt,
              }
            : { ok: false, reason: "not_eligible" };
        return;
      }
    }

    const id = randomUUID();

    tx.insert(salesFollowUp)
      .values({
        id,
        userId: input.userId,
        estimateId: input.estimateId,
        kind: input.kind,
        channel: input.channel,
        message,
        source: input.source,
        requestId: input.requestId,
        createdAt: now,
      })
      .run();

    const sentCount = history.filter((entry) => entry.kind === "sent").length;

    outcome = {
      ok: true,
      id,
      duplicate: false,
      reminderNumber: sentCount + 1,
    };
  });

  return outcome;
}
