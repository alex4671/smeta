/**
 * Fiscal receipts: the receipt side of the two fiscal modes.
 *
 * Receipts are entity-agnostic. One setting (`BILLING_FISCAL_MODE`) decides
 * whether a charge or refund carries a provider-issued receipt; nothing here
 * changes the schema, the states or the renewal tick. The builder is the only
 * place that turns a charge or refund into a `GatewayReceipt`, so checkout,
 * renewals and the refund retry cannot drift apart in vat code, description or
 * total.
 *
 * Amounts stay integer minor units: the gateway owns the provider's decimal
 * conversion, and an item total is copied from the charge, never recomputed,
 * so a receipt cannot disagree with the money that moved by a kopeck.
 */

import { transitionLog } from "../state-machine";
import { formatRuDate } from "../utils/dates";
import {
  billingConfig,
  fiscalConfigIssues,
  type BillingConfig,
} from "./config.server";
import type { GatewayReceipt } from "./gateway.server";
import type { ReceiptPhase } from "./money-state.server";

export { fiscalConfigIssues } from "./config.server";
export { RECEIPT_PHASES, receiptPhase } from "./money-state.server";
export type { ReceiptPhase } from "./money-state.server";

export type ReceiptBlockReason = "missing_payer_email" | "missing_tax_config";

/**
 * What the caller should do about a charge or refund: send no receipt, send
 * the one built here, or refuse to reach the provider until the gap is fixed.
 */
export type ReceiptDecision =
  | { kind: "none" }
  | { kind: "receipt"; receipt: GatewayReceipt }
  | { kind: "blocked"; reason: ReceiptBlockReason };

type ReceiptBaseInput = {
  amountMinor: number;
  currency: string;
  customerEmail: string | null;
  planName: string;
  /** Read per call unless a caller already has the configuration. */
  config?: BillingConfig;
};

export type ChargeReceiptInput = ReceiptBaseInput & {
  periodStart: Date;
  periodEnd: Date;
};

export type RefundReceiptInput = ReceiptBaseInput & {
  /** The paid period the partial refund belongs to, when it is known. */
  periodStart?: Date;
  periodEnd?: Date;
};

function dateLabel(date: Date): string {
  return formatRuDate(date);
}

function planLabel(planName: string): string {
  const trimmed = planName.trim();

  return trimmed.length > 0 ? trimmed : "Про";
}

function chargeDescription(planName: string, start: Date, end: Date): string {
  return (
    planLabel(planName) +
    ": подписка, " +
    dateLabel(start) +
    " — " +
    dateLabel(end)
  );
}

function refundDescription(
  planName: string,
  periodStart: Date | undefined,
  periodEnd: Date | undefined,
): string {
  const base =
    planLabel(planName) +
    ": возврат за неиспользованную часть оплаченного периода";

  return periodStart && periodEnd
    ? base + " (" + dateLabel(periodStart) + " — " + dateLabel(periodEnd) + ")"
    : base;
}

/** The fields the decision reads; a caller may carry more. */
type ReceiptDecisionInput = Omit<ReceiptBaseInput, "planName">;

/** The one tax item every receipt carries, or the reason it cannot. */
function buildReceipt(
  input: ReceiptDecisionInput,
  description: string,
): ReceiptDecision {
  const config = input.config ?? billingConfig();

  if (config.fiscalMode !== "provider") return { kind: "none" };

  const email = input.customerEmail?.trim() ?? "";

  if (!email) return { kind: "blocked", reason: "missing_payer_email" };

  if (fiscalConfigIssues(config).length > 0) {
    return { kind: "blocked", reason: "missing_tax_config" };
  }

  // fiscalConfigIssues has just proved the code is an integer 1-6.
  const vatCode = config.receiptVatCode;

  if (vatCode === null) {
    return { kind: "blocked", reason: "missing_tax_config" };
  }

  return {
    kind: "receipt",
    receipt: {
      customerEmail: email,
      description,
      amountMinor: input.amountMinor,
      currency: input.currency,
      vatCode,
      paymentSubject: config.receiptPaymentSubject,
      paymentMode: config.receiptPaymentMode,
    },
  };
}

/**
 * The receipt for one charge. In `provider` mode every initial payment and
 * every renewal must carry one; a missing payer address or tax configuration
 * blocks the charge instead of creating an invalid receipt. In `none` mode no
 * charge ever carries one.
 */
export function chargeReceipt(input: ChargeReceiptInput): ReceiptDecision {
  return buildReceipt(
    input,
    chargeDescription(input.planName, input.periodStart, input.periodEnd),
  );
}

/**
 * The receipt for a partial refund. Its item total is the refund amount, not
 * the original charge, so the refunded books match what the provider returns.
 */
export function refundReceipt(input: RefundReceiptInput): ReceiptDecision {
  return buildReceipt(
    input,
    refundDescription(input.planName, input.periodStart, input.periodEnd),
  );
}

/**
 * The receipt for a customer's estimate payment or its refund. The payer is
 * the contractor's customer, not a subscriber, so the description comes from
 * the estimate and the item total is the exact amount that moves. Everything
 * else — the fiscal mode, the email requirement and the tax item — is the same
 * builder the subscription uses, so a receipt cannot drift between the two.
 */
export type EstimateReceiptInput = {
  amountMinor: number;
  currency: string;
  customerEmail: string | null;
  description: string;
  config?: BillingConfig;
};

export function estimatePaymentReceipt(
  input: EstimateReceiptInput,
): ReceiptDecision {
  return buildReceipt(input, input.description);
}

export function estimateRefundReceipt(
  input: EstimateReceiptInput,
): ReceiptDecision {
  return buildReceipt(input, input.description);
}

/**
 * Log one receipt decision with the phase it produces. A blocked decision
 * leaves the operation in the phase it already had: checkout refuses before
 * any row exists, renewal records a failed attempt, and a refund stays
 * pending for the retry. Nothing is ever sent without the receipt.
 */
export function logReceiptDecision(input: {
  flow:
    | "checkout"
    | "renewal"
    | "refund"
    | "estimate-payment"
    | "estimate-refund";
  from: ReceiptPhase;
  decision: ReceiptDecision;
}): ReceiptPhase {
  const to: ReceiptPhase =
    input.decision.kind === "blocked"
      ? input.from
      : input.decision.kind === "receipt"
        ? "pending"
        : "not_required";

  transitionLog({
    machine: "receipt",
    from: input.from,
    event: "decided:" + input.flow,
    to,
    outcome: input.decision.kind === "blocked" ? "rejected" : "applied",
    ...(input.decision.kind === "blocked"
      ? { reason: input.decision.reason }
      : {}),
  });

  return to;
}

/** The sentence a page can show for a receipt that blocks the operation. */
export function receiptBlockedMessage(reason: ReceiptBlockReason): string {
  switch (reason) {
    case "missing_payer_email":
      return "Для чека об оплате нужен адрес электронной почты. Сначала добавьте его в аккаунте.";
    case "missing_tax_config":
      return "Чеки об оплате настроены неверно. Обратитесь в поддержку.";
  }
}
