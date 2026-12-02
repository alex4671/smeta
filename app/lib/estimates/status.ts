import { applied, rejected, type TransitionOutcome } from "../state-machine";

/**
 * The estimate lifecycle. It is a small explicit machine: the phase decides
 * which events are allowed, and only the owner flow or a public action may
 * apply one. Persistence and timestamps live in `status.server.ts`; this
 * module stays pure so the policy is table-tested on its own.
 *
 * Workflow: draft → sent → viewed → approved → in_progress → completed, with
 * archive from any live phase and a rejection that carries a reason. A
 * rejected estimate goes back to draft before it can be sent again, so a
 * revision is edited and re-sent instead of jumping back into the funnel.
 */

export const ESTIMATE_STATUSES = [
  "draft",
  "sent",
  "viewed",
  "approved",
  "in_progress",
  "completed",
  "rejected",
  "archived",
] as const;

export type EstimateStatus = (typeof ESTIMATE_STATUSES)[number];

export const ESTIMATE_STATUS_EVENTS = [
  "send",
  "view",
  "approve",
  "reject",
  "start",
  "complete",
  "archive",
  "unarchive",
  "reopen",
] as const;

export type EstimateStatusEvent = (typeof ESTIMATE_STATUS_EVENTS)[number];

/**
 * Events a public page may trigger on its own. Sending, starting work,
 * completing and archiving stay with the owner.
 */
export const PUBLIC_ESTIMATE_STATUS_EVENTS = [
  "view",
  "approve",
  "reject",
] as const;

export type PublicEstimateStatusEvent =
  (typeof PUBLIC_ESTIMATE_STATUS_EVENTS)[number];

export type EstimateStatusRejection = "invalid_transition";

type TransitionTable = Record<
  EstimateStatus,
  Partial<Record<EstimateStatusEvent, EstimateStatus>>
>;

const TRANSITIONS: TransitionTable = {
  draft: { send: "sent", archive: "archived" },
  sent: {
    view: "viewed",
    approve: "approved",
    reject: "rejected",
    archive: "archived",
  },
  // Opening the page again is normal, so a repeated view is an allowed no-op
  // rather than an error the public action would have to special-case.
  viewed: {
    view: "viewed",
    approve: "approved",
    reject: "rejected",
    archive: "archived",
  },
  approved: { start: "in_progress", archive: "archived" },
  in_progress: { complete: "completed", archive: "archived" },
  completed: { archive: "archived" },
  rejected: { reopen: "draft", archive: "archived" },
  archived: { unarchive: "draft" },
};

const LABELS: Record<EstimateStatus, string> = {
  draft: "Черновик",
  sent: "Отправлена",
  viewed: "Просмотрена",
  approved: "Согласована",
  in_progress: "В работе",
  completed: "Завершена",
  rejected: "Отклонена",
  archived: "В архиве",
};

const EVENT_LABELS: Record<EstimateStatusEvent, string> = {
  send: "Отправить",
  view: "Просмотр",
  approve: "Согласовать",
  reject: "Отклонить",
  start: "Начать работу",
  complete: "Завершить",
  archive: "В архив",
  unarchive: "Из архива",
  reopen: "Вернуть в работу",
};

/** The workflow order used by the list's "по статусу" sort. */
const RANK: Record<EstimateStatus, number> = {
  draft: 0,
  sent: 1,
  viewed: 2,
  approved: 3,
  in_progress: 4,
  completed: 5,
  rejected: 6,
  archived: 7,
};

export function isEstimateStatus(value: unknown): value is EstimateStatus {
  return (
    typeof value === "string" &&
    (ESTIMATE_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * A legacy or unexpected column value reads as a draft. The first migration
 * backfills existing rows with `draft` anyway, so the reader and the data
 * agree without a second lookup.
 */
export function normalizeEstimateStatus(value: unknown): EstimateStatus {
  return isEstimateStatus(value) ? value : "draft";
}

export function estimateStatusLabel(status: EstimateStatus): string {
  return LABELS[status];
}

export function estimateStatusEventLabel(event: EstimateStatusEvent): string {
  return EVENT_LABELS[event];
}

export function estimateStatusRank(status: EstimateStatus): number {
  return RANK[status];
}

export function isPublicEstimateStatusEvent(
  event: EstimateStatusEvent,
): event is PublicEstimateStatusEvent {
  return (PUBLIC_ESTIMATE_STATUS_EVENTS as readonly string[]).includes(event);
}

/**
 * The one transition policy. A rejected outcome never writes; the caller
 * turns it into a 409 with a clear sentence.
 */
export function nextEstimateStatus(
  current: EstimateStatus,
  event: EstimateStatusEvent,
): TransitionOutcome<EstimateStatus, EstimateStatusRejection> {
  const next = TRANSITIONS[current][event];

  return next === undefined ? rejected("invalid_transition") : applied(next);
}
