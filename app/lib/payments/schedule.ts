import { parseDateInput, type ParseResult } from "../estimates/inputs";
import { parseRubMinor } from "../utils/money";

/**
 * Payment schedule and manual payments for one estimate.
 *
 * A milestone is a planned amount with an expected date. A payment is money
 * that actually arrived. Neither "overdue" nor "paid" is stored: both are
 * derived here from the calendar day and the settled payments, so the stored
 * rows never lie after midnight or after a correcting entry.
 *
 * Money is integer kopeck everywhere, like the estimate totals. Allocation is
 * an integer partition, not a proportional split: the oldest settled payment
 * pays the earliest milestone first, and the last milestone may be partial.
 */

export const MILESTONE_KINDS = ["advance", "stage", "final"] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];

export const MILESTONE_STATUSES = ["planned", "canceled"] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

export const PAYMENT_METHODS = ["online", "transfer", "cash", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** A payment the owner records by hand: online arrives through ticket 17. */
export const MANUAL_PAYMENT_METHODS = ["transfer", "cash", "other"] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  "succeeded",
  "pending",
  "failed",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const MILESTONE_AMOUNT_MAX_MINOR = 1_000_000_000_000;
export const PAYMENT_COMMENT_MAX = 1000;

export type MilestoneDerivedStatus =
  | "paid"
  | "partial"
  | "overdue"
  | "expected"
  | "canceled";

export function readMilestoneKind(value: unknown): MilestoneKind | null {
  return typeof value === "string" &&
    (MILESTONE_KINDS as readonly string[]).includes(value)
    ? (value as MilestoneKind)
    : null;
}

export function readMilestoneStatus(value: unknown): MilestoneStatus | null {
  return typeof value === "string" &&
    (MILESTONE_STATUSES as readonly string[]).includes(value)
    ? (value as MilestoneStatus)
    : null;
}

export function readPaymentMethod(value: unknown): PaymentMethod | null {
  return typeof value === "string" &&
    (PAYMENT_METHODS as readonly string[]).includes(value)
    ? (value as PaymentMethod)
    : null;
}

export function readManualPaymentMethod(
  value: unknown,
): ManualPaymentMethod | null {
  return typeof value === "string" &&
    (MANUAL_PAYMENT_METHODS as readonly string[]).includes(value)
    ? (value as ManualPaymentMethod)
    : null;
}

export function readPaymentStatus(value: unknown): PaymentStatus | null {
  return typeof value === "string" &&
    (PAYMENT_STATUSES as readonly string[]).includes(value)
    ? (value as PaymentStatus)
    : null;
}

export function milestoneKindLabel(kind: string): string {
  switch (kind) {
    case "advance":
      return "Аванс";
    case "final":
      return "Остаток";
    case "stage":
    default:
      return "Этап";
  }
}

export function paymentMethodLabel(method: string): string {
  switch (method) {
    case "online":
      return "Онлайн";
    case "cash":
      return "Наличные";
    case "other":
      return "Другое";
    case "transfer":
    default:
      return "Перевод";
  }
}

export function paymentStatusLabel(status: string): string {
  switch (status) {
    case "pending":
      return "Ожидает подтверждения";
    case "failed":
      return "Не прошёл";
    case "refunded":
      return "Возврат";
    case "succeeded":
    default:
      return "Получен";
  }
}

export function milestoneDerivedStatusLabel(
  status: MilestoneDerivedStatus,
): string {
  switch (status) {
    case "paid":
      return "Оплачен";
    case "partial":
      return "Оплачен частично";
    case "overdue":
      return "Просрочен";
    case "canceled":
      return "Отменён";
    case "expected":
    default:
      return "Ожидается";
  }
}

/** Only a settled payment is money received; pending and refunded are not. */
export function isCountedPayment(status: unknown): boolean {
  return status === "succeeded";
}

/**
 * What one receipt still contributes to the estimate. A refunded payment
 * contributes nothing; a succeeded one contributes its amount minus whatever
 * was returned. Clamping keeps a corrupt negative or oversized refund from
 * turning into negative money.
 */
export function settledPaymentMinor(payment: SchedulePayment): number {
  if (!isCountedPayment(payment.status)) return 0;

  const amount = Math.max(0, payment.amountMinor);
  const refunded = Math.max(0, payment.refundedMinor ?? 0);

  return Math.max(0, amount - refunded);
}

export type MilestoneInput = {
  kind: MilestoneKind;
  amountMinor: number;
  dueDate: Date;
  status: MilestoneStatus;
};

export type PaymentInput = {
  amountMinor: number;
  paidAt: Date;
  method: ManualPaymentMethod;
  comment: string;
  allowOverpayment: boolean;
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

export function parseMilestoneInput(
  formData: FormData,
): ParseResult<MilestoneInput> {
  const kind = readMilestoneKind(text(formData, "kind"));

  if (!kind) return { ok: false, error: "Выберите вид этапа." };

  const amountMinor = parseRubMinor(text(formData, "amount"));

  if (
    amountMinor === null ||
    amountMinor <= 0 ||
    amountMinor > MILESTONE_AMOUNT_MAX_MINOR
  ) {
    return { ok: false, error: "Укажите сумму этапа больше нуля." };
  }

  const dueDate = parseDateInput(text(formData, "dueDate"));

  if (!dueDate.ok) return dueDate;
  if (dueDate.value === null) {
    return { ok: false, error: "Укажите дату ожидания платежа." };
  }

  const rawStatus = text(formData, "status");
  const status =
    rawStatus.length === 0 ? "planned" : readMilestoneStatus(rawStatus);

  if (!status) return { ok: false, error: "Неизвестный статус этапа." };

  return {
    ok: true,
    value: { kind, amountMinor, dueDate: dueDate.value, status },
  };
}

export function parsePaymentInput(
  formData: FormData,
): ParseResult<PaymentInput> {
  const amountMinor = parseRubMinor(text(formData, "amount"));

  if (amountMinor === null || amountMinor <= 0) {
    return { ok: false, error: "Укажите сумму платежа больше нуля." };
  }

  const paidAt = parseDateInput(text(formData, "paidAt"));

  if (!paidAt.ok) return paidAt;
  if (paidAt.value === null) {
    return { ok: false, error: "Укажите дату платежа." };
  }

  const method = readManualPaymentMethod(text(formData, "method"));

  if (!method) {
    return { ok: false, error: "Выберите способ оплаты." };
  }

  const comment = text(formData, "comment");

  if (comment.length > PAYMENT_COMMENT_MAX) {
    return {
      ok: false,
      error: "Комментарий не длиннее " + PAYMENT_COMMENT_MAX + " символов.",
    };
  }

  return {
    ok: true,
    value: {
      amountMinor,
      paidAt: paidAt.value,
      method,
      comment,
      allowOverpayment: formData.get("allowOverpayment") === "1",
    },
  };
}

export type ScheduleMilestone = {
  id: string;
  kind: string;
  amountMinor: number;
  dueDate: Date | null;
  status: string;
  position: number;
};

export type SchedulePayment = {
  id: string;
  amountMinor: number;
  paidAt: Date;
  status: string;
  method: string;
  /**
   * Money already returned against this receipt, in integer kopeck. A partial
   * refund leaves the payment "succeeded" and only this amount stops counting;
   * an omitted value is the common zero.
   */
  refundedMinor?: number;
  /**
   * The stage the customer chose to pay online. It is a preference, not a
   * separate ledger: the payment pays this stage first and only the leftover
   * falls through to the oldest stage. Manual entries leave it null.
   */
  milestoneId?: string | null;
};

export type AllocatedMilestone = {
  id: string;
  amountMinor: number;
  allocatedMinor: number;
  remainingMinor: number;
  status: MilestoneDerivedStatus;
};

export type PaymentScheduleSummary = {
  totalMinor: number;
  receivedMinor: number;
  scheduledMinor: number;
  allocatedMinor: number;
  expectedMinor: number;
  overdueMinor: number;
  remainingDebtMinor: number;
  overpaymentMinor: number;
  discrepancyMinor: number;
};

const DAY_MS = 86_400_000;

function asDate(value: Date | string | number): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Midnight UTC as a whole day number, so a time of day never moves a bucket. */
function utcDayIndex(value: Date | string | number): number {
  const date = asDate(value);

  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) /
      DAY_MS,
  );
}

function assertAmount(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(name + " must be a non-negative safe integer.");
  }

  return value;
}

function safeSum(values: readonly number[], name: string): number {
  let total = 0n;

  for (const value of values) {
    assertAmount(value, name);
    total += BigInt(value);
  }

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(name + " is outside the safe integer range.");
  }

  return Number(total);
}

function compareMilestones(
  left: ScheduleMilestone,
  right: ScheduleMilestone,
): number {
  const leftDay =
    left.dueDate === null ? Number.MAX_SAFE_INTEGER : utcDayIndex(left.dueDate);
  const rightDay =
    right.dueDate === null
      ? Number.MAX_SAFE_INTEGER
      : utcDayIndex(right.dueDate);

  if (leftDay !== rightDay) return leftDay - rightDay;
  if (left.position !== right.position) return left.position - right.position;

  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function comparePayments(
  left: SchedulePayment,
  right: SchedulePayment,
): number {
  const leftDay = utcDayIndex(left.paidAt);
  const rightDay = utcDayIndex(right.paidAt);

  if (leftDay !== rightDay) return leftDay - rightDay;
  if (left.id === right.id) return 0;

  return left.id < right.id ? -1 : 1;
}

function isCanceled(milestone: ScheduleMilestone): boolean {
  return milestone.status === "canceled";
}

/**
 * Distribute settled payments over active milestones, earliest due date first.
 * A canceled milestone takes nothing; a pending, failed or refunded payment
 * is not money received. The result follows the input order, so a UI can map
 * over the rows it already has.
 */
export function allocatePayments(
  milestones: readonly ScheduleMilestone[],
  payments: readonly SchedulePayment[],
  today: Date | string | number = new Date(),
): AllocatedMilestone[] {
  const todayIndex = utcDayIndex(today);
  const active = milestones.filter((milestone) => !isCanceled(milestone));

  // The filter above already built a new array, so sorting it in place touches
  // nothing the caller owns.
  // oxlint-disable-next-line unicorn/no-array-sort
  active.sort(compareMilestones);

  const settled = payments.filter((entry) => isCountedPayment(entry.status));

  // oxlint-disable-next-line unicorn/no-array-sort
  settled.sort(comparePayments);

  const need = new Map<string, number>();
  const allocated = new Map<string, number>();

  for (const milestone of active) {
    need.set(milestone.id, Math.max(0, milestone.amountMinor));
    allocated.set(milestone.id, 0);
  }

  // Each payment pays its chosen stage first, then the oldest stage with a
  // need left. A targeted online payment therefore reduces exactly the stage
  // the customer saw, while an untargeted manual entry keeps the old
  // earliest-first behaviour.
  for (const payment of settled) {
    let left = settledPaymentMinor(payment);
    const preferred = payment.milestoneId
      ? need.get(payment.milestoneId)
      : undefined;

    if (payment.milestoneId && preferred !== undefined && preferred > 0) {
      const take = Math.min(preferred, left);

      allocated.set(
        payment.milestoneId,
        (allocated.get(payment.milestoneId) ?? 0) + take,
      );
      need.set(payment.milestoneId, preferred - take);
      left -= take;
    }

    for (const milestone of active) {
      if (left <= 0) break;

      const remaining = need.get(milestone.id) ?? 0;

      if (remaining <= 0) continue;

      const take = Math.min(remaining, left);

      allocated.set(milestone.id, (allocated.get(milestone.id) ?? 0) + take);
      need.set(milestone.id, remaining - take);
      left -= take;
    }
  }

  return milestones.map((milestone) => {
    const amountMinor = Math.max(0, milestone.amountMinor);
    const canceled = isCanceled(milestone);
    const allocatedMinor = canceled ? 0 : (allocated.get(milestone.id) ?? 0);
    const remainingMinor = canceled
      ? 0
      : Math.max(0, amountMinor - allocatedMinor);
    const dueIndex =
      milestone.dueDate === null ? null : utcDayIndex(milestone.dueDate);

    let status: MilestoneDerivedStatus;

    if (canceled) {
      status = "canceled";
    } else if (amountMinor > 0 && allocatedMinor >= amountMinor) {
      status = "paid";
    } else if (dueIndex !== null && dueIndex < todayIndex) {
      status = "overdue";
    } else if (allocatedMinor > 0) {
      status = "partial";
    } else {
      status = "expected";
    }

    return {
      id: milestone.id,
      amountMinor,
      allocatedMinor,
      remainingMinor,
      status,
    };
  });
}

/**
 * The one derived money view of an estimate: what came in, what the plan
 * still expects, what is past due, and what the customer still owes on the
 * estimate total. The schedule may cover more or less than the estimate; the
 * signed discrepancy says so instead of blocking the plan.
 */
export function summarizeSchedule(input: {
  totalMinor: number;
  milestones: readonly ScheduleMilestone[];
  payments: readonly SchedulePayment[];
  today?: Date | string | number;
}): PaymentScheduleSummary {
  const totalMinor = assertAmount(input.totalMinor, "Estimate total");
  const allocations = allocatePayments(
    input.milestones,
    input.payments,
    input.today,
  );
  const canceledIds = new Set(
    input.milestones
      .filter((milestone) => isCanceled(milestone))
      .map((milestone) => milestone.id),
  );
  const activeAllocations = allocations.filter(
    (entry) => !canceledIds.has(entry.id),
  );
  const receivedMinor = safeSum(
    input.payments
      .filter((entry) => isCountedPayment(entry.status))
      .map((entry) => settledPaymentMinor(entry)),
    "Received amount",
  );
  const scheduledMinor = safeSum(
    activeAllocations.map((entry) => entry.amountMinor),
    "Scheduled amount",
  );
  const allocatedMinor = safeSum(
    activeAllocations.map((entry) => entry.allocatedMinor),
    "Allocated amount",
  );
  const overdueMinor = safeSum(
    activeAllocations
      .filter((entry) => entry.status === "overdue")
      .map((entry) => entry.remainingMinor),
    "Overdue amount",
  );
  const expectedMinor = safeSum(
    activeAllocations
      .filter((entry) => entry.status !== "overdue")
      .map((entry) => entry.remainingMinor),
    "Expected amount",
  );
  const remainingDebtMinor = Math.max(0, totalMinor - receivedMinor);
  const overpaymentMinor = Math.max(0, receivedMinor - totalMinor);
  const discrepancyMinor = scheduledMinor - totalMinor;

  if (!Number.isSafeInteger(discrepancyMinor)) {
    throw new Error("Schedule discrepancy is outside the safe integer range.");
  }

  return {
    totalMinor,
    receivedMinor,
    scheduledMinor,
    allocatedMinor,
    expectedMinor,
    overdueMinor,
    remainingDebtMinor,
    overpaymentMinor,
    discrepancyMinor,
  };
}
