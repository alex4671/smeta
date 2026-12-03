import { parseRubMinor } from "../utils/money";
import type { ParseResult } from "../estimates/inputs";

/**
 * The customer's online payment, pure rules.
 *
 * The payer is the contractor's customer, never the contractor, so this module
 * shares only the money vocabulary with subscription billing: the provider,
 * the kopeck and the receipt builder. It never imports an entitlement, a plan
 * or a subscription state, which is what keeps one payment scenario from
 * changing the other.
 *
 * The client sends a stage and, optionally, a part of it. The server rebuilds
 * the remaining amount from the stored schedule and the settled payments; the
 * submitted figure is only ever a request to pay less, never an amount to
 * trust.
 */

export const ESTIMATE_PAYMENT_CURRENCY = "RUB";
export const ESTIMATE_PAYMENT_PROVIDER = "yookassa";

export const PUBLIC_PAYMENT_METHODS = ["card", "sbp"] as const;
export type PublicPaymentMethod = (typeof PUBLIC_PAYMENT_METHODS)[number];

export const PAYER_EMAIL_MAX = 254;
/** The provider prints this line in its description, which is 128 chars max. */
export const PAYMENT_PURPOSE_MAX = 128;
export const ONLINE_PAYMENT_AMOUNT_MAX_MINOR = 1_000_000_000_000;

export function readPublicPaymentMethod(
  value: unknown,
): PublicPaymentMethod | null {
  return typeof value === "string" &&
    (PUBLIC_PAYMENT_METHODS as readonly string[]).includes(value)
    ? (value as PublicPaymentMethod)
    : null;
}

export function paymentMethodLabel(method: string): string {
  switch (method) {
    case "sbp":
      return "СБП";
    case "card":
    default:
      return "Банковская карта";
  }
}

/** What the provider's page should preselect: a card form or an SBP QR. */
export function providerPaymentMethodType(
  method: PublicPaymentMethod,
): "bank_card" | "sbp" {
  return method === "sbp" ? "sbp" : "bank_card";
}

export type PublicPaymentInput = {
  milestoneId: string;
  /** Null means "the whole remaining amount of the stage". */
  amountMinor: number | null;
  method: PublicPaymentMethod;
  /** Null when the payer did not leave one; required only for a fiscal receipt. */
  payerEmail: string | null;
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

/**
 * The public form. The amount field is optional: a blank field pays the whole
 * remaining stage, a filled one pays that part of it. An email is optional
 * until the deployment issues fiscal receipts; the server blocks the charge
 * rather than send one without an address.
 */
export function parsePublicPaymentInput(
  formData: FormData,
): ParseResult<PublicPaymentInput> {
  const milestoneId = text(formData, "milestoneId");

  if (milestoneId.length === 0) {
    return { ok: false, error: "Выберите этап для оплаты." };
  }

  const method = readPublicPaymentMethod(text(formData, "method"));

  if (!method) {
    return { ok: false, error: "Выберите способ оплаты." };
  }

  const rawAmount = text(formData, "amount");
  let amountMinor: number | null = null;

  if (rawAmount.length > 0) {
    const parsed = parseRubMinor(rawAmount);

    if (
      parsed === null ||
      parsed <= 0 ||
      parsed > ONLINE_PAYMENT_AMOUNT_MAX_MINOR
    ) {
      return { ok: false, error: "Укажите сумму больше нуля." };
    }

    amountMinor = parsed;
  }

  const rawEmail = text(formData, "email");
  let payerEmail: string | null = null;

  if (rawEmail.length > 0) {
    if (
      rawEmail.length > PAYER_EMAIL_MAX ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
    ) {
      return {
        ok: false,
        error: "Укажите корректный адрес электронной почты.",
      };
    }

    payerEmail = rawEmail;
  }

  return {
    ok: true,
    value: { milestoneId, amountMinor, method, payerEmail },
  };
}

/**
 * The remaining amount of a stage. Settled payments reserve their share
 * through the allocation; a pending online attempt reserves the part it is
 * about to charge, so a double submit cannot open two full-stage payments.
 */
export function milestoneRemainingMinor(input: {
  amountMinor: number;
  allocatedMinor: number;
  reservedMinor?: number;
}): number {
  const amount = Math.max(0, Math.trunc(input.amountMinor));
  const allocated = Math.max(0, Math.trunc(input.allocatedMinor));
  const reserved = Math.max(0, Math.trunc(input.reservedMinor ?? 0));

  return Math.max(0, amount - allocated - reserved);
}

/** The stage is worth paying only while some of it is still unpaid. */
export function isMilestonePayable(input: {
  status: string;
  remainingMinor: number;
}): boolean {
  return input.status !== "canceled" && input.remainingMinor > 0;
}

/**
 * The estimate may accept money after it was sent and before it is archived.
 * A rejected or archived document must be corrected by the contractor first.
 */
export function canPayEstimate(status: string): boolean {
  return (
    status === "sent" ||
    status === "viewed" ||
    status === "approved" ||
    status === "in_progress" ||
    status === "completed"
  );
}

export type ShareLinkAction = "view" | "approval" | "payment" | "message";

/**
 * What a link's purpose allows. "all" is the historic link and keeps every
 * action; a narrower link closes the actions it does not name. The check lives
 * here so the page, the approval action and the payment action agree.
 */
export function shareLinkAllowsPurpose(
  purpose: string,
  action: ShareLinkAction,
): boolean {
  if (purpose === "all") return true;
  if (purpose === "view") return action === "view";
  if (purpose === "approval") {
    return action === "view" || action === "approval" || action === "message";
  }
  if (purpose === "payment") return action === "view" || action === "payment";

  return false;
}

function bounded(value: string, max: number): string {
  const trimmed = value.trim();

  return trimmed.length <= max ? trimmed : trimmed.slice(0, max);
}

/** The provider's purpose line, copied from the server's own document. */
export function paymentPurposeText(input: {
  estimateTitle: string;
  estimateNumber: string | null;
  milestoneLabel: string;
}): string {
  const number = input.estimateNumber?.trim();
  const title = input.estimateTitle.trim();
  const basis = number ? `смете № ${number} «${title}»` : `смете «${title}»`;

  return bounded(
    `Оплата этапа «${input.milestoneLabel}» по ${basis}`,
    PAYMENT_PURPOSE_MAX,
  );
}

/** The receipt item is the same sentence the provider charge describes. */
export function paymentReceiptDescription(purpose: string): string {
  return bounded(purpose, PAYMENT_PURPOSE_MAX);
}

export function refundPurposeText(input: {
  estimateTitle: string;
  estimateNumber: string | null;
  amountLabel: string;
}): string {
  const number = input.estimateNumber?.trim();
  const title = input.estimateTitle.trim();
  const basis = number ? `смете № ${number} «${title}»` : `смете «${title}»`;

  return bounded(
    `Возврат ${input.amountLabel} по ${basis}`,
    PAYMENT_PURPOSE_MAX,
  );
}

/** A stable provider idempotency key: one attempt row, one charge. */
export function onlinePaymentIdempotencyKey(paymentId: string): string {
  return "estimate-payment:" + paymentId;
}

export function estimateRefundIdempotencyKey(refundId: string): string {
  return "estimate-refund:" + refundId;
}

/** Provider payment status -> the row status the schedule understands. */
export function estimatePaymentStatusFromProvider(
  status: string,
  paid: boolean,
): "succeeded" | "pending" | "failed" {
  if (paid || status === "succeeded") return "succeeded";

  if (status === "canceled") return "failed";

  return "pending";
}
