import type { PaymentStatus, ReceiptState } from "../db/billing-schema";
import type { FiscalMode } from "./config.server";
import type { ProviderRefund } from "./gateway.server";
import { parseAmountMinor } from "./plans.server";

/**
 * The pure policy for the three money side effects: a refund, the consent it
 * depends on, and the fiscal receipt that either one may carry.
 *
 * Nothing here touches the database or the provider. The flow modules write
 * the columns the decisions name and keep their conditional guards; this
 * module only turns stored rows and a provider copy into named phases.
 */

/* -------------------------------------------------------------------------- */
/* Refund                                                                     */
/* -------------------------------------------------------------------------- */

export const REFUND_PHASES = [
  "none",
  "pending_unsent",
  "pending_sent",
  "succeeded",
  "canceled",
  "mismatch",
] as const;

export type RefundPhaseName = (typeof REFUND_PHASES)[number];

/** The two columns that distinguish a refund the provider has not seen. */
export type RefundPhaseRow = {
  status: PaymentStatus;
  providerRefundId: string | null;
};

export type RefundMismatchReason = "provider_refund_id" | "amount";

export type RefundPhase = {
  phase: RefundPhaseName;
  /** The stored status; null when there is no row. */
  status: PaymentStatus | null;
  providerRefundId: string | null;
  /** Set only for a provider disagreement, which is never persisted. */
  reason: RefundMismatchReason | null;
  isTerminal: boolean;
  /** Pending and never sent: the retry must create the refund. */
  awaitsProviderCall: boolean;
  /** Pending and already sent: the retry must fetch the existing refund. */
  awaitsProviderCopy: boolean;
};

/**
 * Name the phase from the refund row alone. One refund per payment is the
 * schema's invariant, so there is exactly one row to read.
 *
 * A refund is only ever written as pending, succeeded or canceled. A legacy
 * row with any other status was closed by a writer that no longer exists and
 * is treated like a canceled refund: terminal and never retried.
 */
export function refundPhase(row: RefundPhaseRow | null): RefundPhase {
  if (!row) {
    return {
      phase: "none",
      status: null,
      providerRefundId: null,
      reason: null,
      isTerminal: false,
      awaitsProviderCall: false,
      awaitsProviderCopy: false,
    };
  }

  if (row.status === "pending") {
    const sent = row.providerRefundId !== null;

    return {
      phase: sent ? "pending_sent" : "pending_unsent",
      status: row.status,
      providerRefundId: row.providerRefundId,
      reason: null,
      isTerminal: false,
      awaitsProviderCall: !sent,
      awaitsProviderCopy: sent,
    };
  }

  const phase: RefundPhaseName =
    row.status === "succeeded" ? "succeeded" : "canceled";

  return {
    phase,
    status: row.status,
    providerRefundId: row.providerRefundId,
    reason: null,
    isTerminal: true,
    awaitsProviderCall: false,
    awaitsProviderCopy: false,
  };
}

/** The row facts a provider copy is checked against. */
export type RefundApplicationRow = RefundPhaseRow & {
  amountMinor: number;
  currency: string;
  receiptState: ReceiptState;
};

export type RefundSettlementStatus = "pending" | "succeeded" | "canceled";

export type RefundApplicationDecision =
  | {
      kind: "apply";
      status: RefundSettlementStatus;
      receiptState: ReceiptState;
      /** The identifier the adapter writes with the status. */
      providerRefundId: string;
    }
  | { kind: "mismatch"; reason: RefundMismatchReason }
  | { kind: "already_succeeded" };

/**
 * Decide what a provider refund copy means for one stored row.
 *
 * The checks keep their historical order: a provider identifier that is not
 * ours is rejected before the amount is read, and an amount that disagrees
 * leaves the row pending. A settled row is only acknowledged, never written
 * twice.
 */
export function decideRefundApplication(
  row: RefundApplicationRow,
  provider: ProviderRefund,
  fiscalMode: FiscalMode,
): RefundApplicationDecision {
  if (row.providerRefundId && row.providerRefundId !== provider.id) {
    return { kind: "mismatch", reason: "provider_refund_id" };
  }

  const amountMinor = parseAmountMinor(provider.amount.value);
  const currencyMatches =
    provider.amount.currency.toUpperCase() === row.currency.toUpperCase();

  if (amountMinor !== row.amountMinor || !currencyMatches) {
    return { kind: "mismatch", reason: "amount" };
  }

  if (row.status === "succeeded") {
    return { kind: "already_succeeded" };
  }

  const status: RefundSettlementStatus =
    provider.status === "succeeded"
      ? "succeeded"
      : provider.status === "canceled"
        ? "canceled"
        : "pending";

  // A provider refund carries its receipt inside the refund call. The stored
  // row is still left pending on success in provider mode: sent is unreachable
  // for refunds today, and that known quirk is preserved, not silently fixed.
  const receiptState =
    status === "succeeded"
      ? fiscalMode === "provider"
        ? "pending"
        : "none"
      : row.receiptState;

  return {
    kind: "apply",
    status,
    receiptState,
    providerRefundId: provider.id,
  };
}

/**
 * The phase a decision produced. A mismatch keeps the stored row's phase facts
 * and only renames the outcome, because the adapter writes nothing.
 */
export function refundPhaseForProvider(
  row: RefundPhaseRow,
  decision: RefundApplicationDecision,
): RefundPhase {
  switch (decision.kind) {
    case "mismatch":
      return {
        ...refundPhase(row),
        phase: "mismatch",
        reason: decision.reason,
      };
    case "already_succeeded":
      return refundPhase({
        status: "succeeded",
        providerRefundId: row.providerRefundId,
      });
    case "apply":
      return refundPhase({
        status: decision.status,
        providerRefundId: decision.providerRefundId,
      });
  }
}

/* -------------------------------------------------------------------------- */
/* Consent                                                                    */
/* -------------------------------------------------------------------------- */

export const CONSENT_PHASES = ["open", "revoked"] as const;

export type ConsentPhaseName = (typeof CONSENT_PHASES)[number];

export type ConsentPhaseRow = {
  revokedAt: Date | null;
  revocationChannel: string | null;
};

export type ConsentPhase = {
  phase: ConsentPhaseName;
  revokedAt: Date | null;
  channel: string | null;
};

/**
 * A consent is evidence, so its phase is only ever open or revoked. Revocation
 * adds the time and channel to the same row; the wording, amount and period it
 * recorded never change.
 */
export function consentPhase(row: ConsentPhaseRow): ConsentPhase {
  return row.revokedAt
    ? {
        phase: "revoked",
        revokedAt: row.revokedAt,
        channel: row.revocationChannel,
      }
    : { phase: "open", revokedAt: null, channel: null };
}

/* -------------------------------------------------------------------------- */
/* Receipt                                                                    */
/* -------------------------------------------------------------------------- */

export const RECEIPT_PHASES = [
  "not_required",
  "pending",
  "sent",
  "failed",
] as const;

export type ReceiptPhase = (typeof RECEIPT_PHASES)[number];

/**
 * The receipt phase shared by payment attempts and refunds: both store the
 * same receipt_state column. Fiscal mode decides reachability, not the row: in
 * the self-employed mode no receipt is ever required, so every stored state
 * reads as not_required. In provider mode the stored state is the phase.
 */
export function receiptPhase(
  state: ReceiptState,
  fiscalMode: FiscalMode,
): ReceiptPhase {
  if (fiscalMode === "none") return "not_required";

  switch (state) {
    case "pending":
      return "pending";
    case "sent":
      return "sent";
    case "failed":
      return "failed";
    case "none":
      return "not_required";
  }
}
