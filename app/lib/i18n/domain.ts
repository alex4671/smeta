/**
 * The domain label lookups, localized. The domain modules keep their Russian
 * defaults so the owner's interface and stored snapshots stay unchanged; the
 * customer-facing page and documents call these helpers with the visit's
 * locale instead of inventing a second vocabulary.
 */
import type { EstimateStatus } from "../estimates/status";
import type { RequisiteField, TermField } from "../estimates/terms";
import { readBudgetVariant, type BudgetVariant } from "../estimates/variants";
import type { MilestoneKind } from "../payments/schedule";
import type { PhotoKind } from "../photos/photo-kind";
import type { Locale } from "./locale";
import { t } from "./messages";

const STATUS_KEYS: Record<EstimateStatus, Parameters<typeof t>[1]> = {
  draft: "status.draft",
  sent: "status.sent",
  viewed: "status.viewed",
  approved: "status.approved",
  in_progress: "status.inProgress",
  completed: "status.completed",
  rejected: "status.rejected",
  archived: "status.archived",
};

export function localizedEstimateStatus(
  locale: Locale,
  status: EstimateStatus,
): string {
  return t(locale, STATUS_KEYS[status]);
}

const VARIANT_KEYS: Record<BudgetVariant, Parameters<typeof t>[1]> = {
  standard: "variantName.standard",
  comfort: "variantName.comfort",
  premium: "variantName.premium",
};

export function localizedBudgetVariant(locale: Locale, value: unknown): string {
  return t(locale, VARIANT_KEYS[readBudgetVariant(value)]);
}

export function localizedVariantGroup(locale: Locale, value: unknown): string {
  return value === null || value === undefined
    ? t(locale, "variant.common")
    : localizedBudgetVariant(locale, value);
}

const MILESTONE_KEYS: Record<MilestoneKind, Parameters<typeof t>[1]> = {
  advance: "milestone.advance",
  stage: "milestone.stage",
  final: "milestone.final",
};

export function localizedMilestoneKind(locale: Locale, kind: string): string {
  return t(locale, MILESTONE_KEYS[kind as MilestoneKind] ?? "milestone.stage");
}

export function localizedMilestoneStatus(
  locale: Locale,
  status: string,
): string {
  switch (status) {
    case "paid":
      return t(locale, "milestoneStatus.paid");
    case "partial":
      return t(locale, "milestoneStatus.partial");
    case "overdue":
      return t(locale, "milestoneStatus.overdue");
    case "canceled":
      return t(locale, "milestoneStatus.canceled");
    default:
      return t(locale, "milestoneStatus.expected");
  }
}

export function localizedPaymentStatus(locale: Locale, status: string): string {
  switch (status) {
    case "pending":
      return t(locale, "paymentStatus.pending");
    case "failed":
      return t(locale, "paymentStatus.failed");
    case "refunded":
      return t(locale, "paymentStatus.refunded");
    default:
      return t(locale, "paymentStatus.succeeded");
  }
}

export function localizedPaymentMethod(locale: Locale, method: string): string {
  switch (method) {
    case "online":
      return t(locale, "paymentMethod.online");
    case "cash":
      return t(locale, "paymentMethod.cash");
    case "other":
      return t(locale, "paymentMethod.other");
    default:
      return t(locale, "paymentMethod.transfer");
  }
}

const PHOTO_KEYS: Record<PhotoKind, Parameters<typeof t>[1]> = {
  before: "photo.before",
  after: "photo.after",
  hidden_work: "photo.hiddenWork",
  other: "photo.other",
};

export function localizedPhotoKind(locale: Locale, kind: PhotoKind): string {
  return t(locale, PHOTO_KEYS[kind]);
}

export function localizedTermLabel(locale: Locale, field: TermField): string {
  return t(locale, ("term." + field) as Parameters<typeof t>[1]);
}

export function localizedRequisiteLabel(
  locale: Locale,
  field: string,
  fallback: string,
): string {
  const key = "requisite." + field;

  if (!(key in MESSAGES_KEYS)) return fallback;

  return t(locale, key as Parameters<typeof t>[1]);
}

const MESSAGES_KEYS: Record<string, true> = {
  "requisite.legalName": true,
  "requisite.inn": true,
  "requisite.ogrn": true,
  "requisite.bankName": true,
  "requisite.bankAccount": true,
  "requisite.bankBik": true,
  "requisite.bankCorrAccount": true,
};

export function localizedRequisiteFields<
  T extends { field: string; label: string },
>(locale: Locale, fields: ReadonlyArray<T>): T[] {
  return fields.map((item) => ({
    ...item,
    label: localizedRequisiteLabel(locale, item.field, item.label),
  }));
}

export function localizedScheduleKind(locale: Locale, kind: string): string {
  return t(
    locale,
    kind === "task" ? "schedule.kindTask" : "schedule.kindStage",
  );
}

export function localizedSchedulePhase(locale: Locale, phase: string): string {
  switch (phase) {
    case "done":
      return t(locale, "schedule.phaseDone");
    case "canceled":
      return t(locale, "schedule.phaseCanceled");
    case "overdue":
      return t(locale, "schedule.phaseOverdue");
    case "blocked":
      return t(locale, "schedule.phaseBlocked");
    case "in_progress":
      return t(locale, "schedule.phaseInProgress");
    default:
      return t(locale, "schedule.phasePlanned");
  }
}

export function localizedInvoiceStatus(locale: Locale, status: string): string {
  switch (status) {
    case "paid":
      return t(locale, "invoiceStatus.paid");
    case "canceled":
      return t(locale, "invoiceStatus.canceled");
    default:
      return t(locale, "invoiceStatus.issued");
  }
}

export type { RequisiteField, TermField };
