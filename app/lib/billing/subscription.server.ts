import { randomUUID } from "node:crypto";

import { and, desc, eq, isNotNull, isNull, lte, max } from "drizzle-orm";

import {
  consent,
  payment,
  refund,
  subscription,
  type PaymentKind,
  type PaymentStatus,
  type ReceiptState,
  type SubscriptionStatus,
} from "../db/billing-schema";
import { db } from "../db/db.server";
import { mapWithConcurrency } from "../utils/concurrency";
import { formatRuDate } from "../utils/dates";
import {
  applied,
  rejected,
  transitionLog,
  type TransitionOutcome,
} from "../state-machine";
import { sendSubscriptionSuspendedEmail } from "./billing-emails.server";
import { billingLog } from "./billing-log.server";
import { billingConfig } from "./config.server";
import { describeDecline } from "./dunning.server";
import {
  entitlementGrantsAccess,
  entitlementPhase,
  entitlementsForAccess,
  logEntitlementDecision,
  type EntitlementPhase,
} from "./entitlement.server";
import type { ProviderCard } from "./gateway.server";
import { refundPhase, type RefundPhaseName } from "./money-state.server";
import {
  addMonthsClamped,
  formatInterval,
  formatRub,
  getPlan,
  type Plan,
} from "./plans.server";

export type { PaymentKind, PaymentStatus, ReceiptState, SubscriptionStatus };

type SubscriptionRowBase = typeof subscription.$inferSelect;

/**
 * A Subscription row. `pendingPlanId` is optional in the type because test
 * fixtures and pre-migration snapshots predate it; the database column itself
 * is nullable and every real row has the property.
 */
export type SubscriptionRow = Omit<SubscriptionRowBase, "pendingPlanId"> & {
  pendingPlanId?: string | null;
};
/**
 * A Payment row. `planId` and `promoCodeId` are optional in the type because
 * test fixtures and pre-migration snapshots predate them; the database columns
 * are nullable and every real row written after this ticket has them.
 */
export type PaymentRow = Omit<
  typeof payment.$inferSelect,
  "planId" | "promoCodeId"
> & {
  planId?: string | null;
  promoCodeId?: string | null;
};
export type RefundRow = typeof refund.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Four suspension notices in flight, inside the mailer's rate budget. */
const SETTLEMENT_NOTICE_CONCURRENCY = 4;

/**
 * The Subscription read model.
 *
 * | phase | stored signal | access | next move |
 * | --- | --- | --- | --- |
 * | incomplete | status incomplete | none | confirm the first payment |
 * | active | status active | to period end + grace | renew |
 * | active_cancelling | active + cancelAtPeriodEnd | to period end | settle canceled |
 * | past_due | past_due + method + retries | dunning window | retry |
 * | past_due_cancelling | past_due + cancelAtPeriodEnd | dunning window | settle |
 * | past_due_no_payment_method | past_due, no stored method | dunning window | add a card |
 * | suspended | suspended, or dunning window over | none | start again |
 * | rebind_required | stored method is dead | none | new consent |
 * | canceled | canceled, or cancelling period over | none | start again |
 *
 * The selector only reads. Settlement and entitlement remain their own
 * modules; a page that renders a phase never re-derives it from flags.
 *
 * ## Start transitions
 *
 * `transitionSubscription` is the one policy for how a checkout prepares a
 * Subscription and how an Initial payment turns it active. It never writes:
 * the caller applies the patch and keeps the conditional SQL guard.
 *
 * | from | event | to | otherwise |
 * | --- | --- | --- | --- |
 * | none | checkout_prepared | incomplete | |
 * | incomplete / canceled / suspended / rebind_required | checkout_prepared | incomplete | |
 * | active | checkout_prepared | — | already_active |
 * | past_due | checkout_prepared | — | recovery_required |
 * | past_due | recovery_checkout_prepared | unchanged, intent recorded | |
 * | none | recovery_checkout_prepared | — | no_subscription |
 * | not past_due | recovery_checkout_prepared | — | not_recoverable |
 * | incomplete | initial_payment_succeeded | active, starts now, keeps a recorded stop | |
 * | past_due | initial_payment_succeeded | active, starts now at the paid plan | |
 * | active | initial_payment_succeeded | active, no write | |
 * | canceled / suspended / rebind_required | initial_payment_succeeded | — | already_stopped |
 * | none | initial_payment_succeeded | — | no_subscription |
 *
 * ## Stop transitions
 *
 * | from | event | to | otherwise |
 * | --- | --- | --- | --- |
 * | active / active_cancelling | cancel_requested | active_cancelling | |
 * | past_due / past_due_cancelling / past_due_no_payment_method | cancel_requested | past_due naming | |
 * | incomplete / suspended / rebind_required / canceled | cancel_requested | unchanged phase, cancellation recorded | |
 * | active* / past_due* / suspended / rebind_required / incomplete | cancel_now | canceled | |
 * | canceled | cancel_now | — | already_stopped |
 * | active / active_cancelling | resume_requested | active | not_cancelled / no_payment_method / period_ended |
 * | past_due / past_due_cancelling / past_due_no_payment_method | resume_requested | past_due naming | same reasons |
 * | incomplete / suspended / rebind_required / canceled | resume_requested | — | not_resumable |
 * | any row | payment_method_removed | cancelling phase, no method | |
 * | active, cancelling, at/after the period end | period_ended | canceled | not_due |
 * | past_due, at/after the window end | dunning_window_ended | suspended | not_due |
 * | any row | account_deletion_cleanup | canceled | |
 *
 * The two clock events use the same inclusive boundaries as the settlement
 * update; settlement itself stays one set-based write (ticket 04 owns its
 * per-row decision). A rejected stop event writes nothing.
 */
export const SUBSCRIPTION_PHASE_NAMES = [
  "incomplete",
  "active",
  "active_cancelling",
  "past_due",
  "past_due_cancelling",
  "past_due_no_payment_method",
  "suspended",
  "rebind_required",
  "canceled",
] as const;

export type SubscriptionPhaseName = (typeof SUBSCRIPTION_PHASE_NAMES)[number];

/** The fields the phase selector reads; a full SubscriptionRow fits. */
export type SubscriptionPhaseRow = Pick<
  SubscriptionRow,
  | "status"
  | "cancelAtPeriodEnd"
  | "paymentMethodId"
  | "currentPeriodEnd"
  | "nextRetryAt"
  | "isTest"
  | "lastFailureReason"
>;

export type SubscriptionPhaseConfig = {
  now: Date;
  /** The dunning window used to recognise a row the clock has suspended. */
  dunningDays: number;
};

export type SubscriptionPhase = {
  name: SubscriptionPhaseName;
  /** The stored status, kept for the page's existing labels. */
  status: SubscriptionStatus;
  cancelAtPeriodEnd: boolean;
  hasSavedPaymentMethod: boolean;
  accessEndsAt: Date | null;
  nextRetryAt: Date | null;
  isTest: boolean;
  failureReason: string | null;
  failureCode: PaymentFailureCode | null;
};

/**
 * Every Payment attempt phase the stored row can express without a migration.
 *
 * | phase | stored signal |
 * | --- | --- |
 * | created | pending, no provider identifier |
 * | submitted | pending, provider identifier, no confirmation page |
 * | awaiting_provider | pending, provider identifier and confirmation page |
 * | succeeded / canceled / failed | terminal stored status |
 */
export const PAYMENT_ATTEMPT_PHASES = [
  "created",
  "submitted",
  "awaiting_provider",
  "succeeded",
  "canceled",
  "failed",
] as const;

export type PaymentAttemptPhase = (typeof PAYMENT_ATTEMPT_PHASES)[number];

export type PaymentAttemptRow = Pick<
  PaymentRow,
  "status" | "providerPaymentId" | "confirmationUrl" | "failureReason"
>;

export type PaymentAttemptState = {
  phase: PaymentAttemptPhase;
  isTerminal: boolean;
  providerPaymentId: string | null;
  confirmationUrl: string | null;
  failureReason: string | null;
  failureCode: PaymentFailureCode | null;
  failureMessage: string | null;
};

/**
 * The provider-facing failure vocabulary. A new known string is a compile-time
 * addition to the tables below; an unrecognised provider string stays readable
 * as the raw reason and maps to `unknown` until it earns a code.
 */
export const PAYMENT_FAILURE_CODES = [
  "amount_mismatch",
  "provider_mismatch",
  "provider_abandoned",
  "not_paid",
  "superseded",
  "consent_not_recorded",
  "missing_confirmation_url",
  "missing_subscription",
  "not_activatable",
  "canceled",
  "insufficient_funds",
  "issuer_unavailable",
  "call_issuer",
  "card_expired",
  "permission_revoked",
  "payment_method_restricted",
  "fraud_suspected",
  "invalid_card",
  "unsupported_card",
  "country_not_supported",
  "merchant_canceled",
  "timeout",
  "network",
  "provider_unavailable",
  "three_d_secure_failed",
  "gateway_rejected",
  "gateway_server",
  "gateway_not_configured",
  "gateway_forbidden",
  "gateway_invalid_response",
  "gateway_other",
  "receipt_missing_payer_email",
  "receipt_missing_tax_config",
  "receipt_blocked",
  "unknown",
] as const;

export type PaymentFailureCode = (typeof PAYMENT_FAILURE_CODES)[number];

const EXACT_FAILURE_CODES = {
  amount_mismatch: "amount_mismatch",
  provider_mismatch: "provider_mismatch",
  provider_abandoned: "provider_abandoned",
  not_paid: "not_paid",
  superseded: "superseded",
  consent_not_recorded: "consent_not_recorded",
  missing_confirmation_url: "missing_confirmation_url",
  missing_subscription: "missing_subscription",
  not_activatable: "not_activatable",
  canceled: "canceled",
  cancelled: "canceled",
  payment_canceled: "canceled",
  payment_cancelled: "canceled",
  insufficient_funds: "insufficient_funds",
  issuer_unavailable: "issuer_unavailable",
  call_issuer: "call_issuer",
  card_expired: "card_expired",
  expired_card: "card_expired",
  permission_revoked: "permission_revoked",
  revoked_permission: "permission_revoked",
  payment_method_restricted: "payment_method_restricted",
  restricted_method: "payment_method_restricted",
  method_restricted: "payment_method_restricted",
  fraud_suspected: "fraud_suspected",
  invalid_card: "invalid_card",
  card_invalid: "invalid_card",
  unsupported_card: "unsupported_card",
  card_not_supported: "unsupported_card",
  country_not_supported: "country_not_supported",
  unsupported_country: "country_not_supported",
  merchant_canceled: "merchant_canceled",
  merchant_cancelled: "merchant_canceled",
  canceled_by_merchant: "merchant_canceled",
  cancelled_by_merchant: "merchant_canceled",
  timeout: "timeout",
  gateway_timeout: "timeout",
  network: "network",
  network_error: "network",
  gateway_network: "network",
  provider_unavailable: "provider_unavailable",
  service_unavailable: "provider_unavailable",
  "3d_secure_failed": "three_d_secure_failed",
  "3ds_failed": "three_d_secure_failed",
  three_d_secure_failed: "three_d_secure_failed",
} as const satisfies Record<string, PaymentFailureCode>;

const GATEWAY_FAILURE_CODES = {
  timeout: "timeout",
  network: "network",
  rejected: "gateway_rejected",
  server: "gateway_server",
  not_configured: "gateway_not_configured",
  forbidden: "gateway_forbidden",
  invalid_response: "gateway_invalid_response",
} as const satisfies Record<string, PaymentFailureCode>;

const RECEIPT_FAILURE_CODES = {
  missing_payer_email: "receipt_missing_payer_email",
  missing_tax_config: "receipt_missing_tax_config",
} as const satisfies Record<string, PaymentFailureCode>;

function normaliseFailureReason(reason: string): string {
  return reason
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function platformFailureCode(
  code: string,
  table: Record<string, PaymentFailureCode>,
  fallback: PaymentFailureCode,
): PaymentFailureCode {
  return Object.hasOwn(table, code) ? table[code]! : fallback;
}

/**
 * Map any stored failure string to its typed code. The raw string is never
 * discarded: callers keep the row's `failureReason` for support and logs.
 */
export function paymentFailureCode(
  reason: string | null | undefined,
): PaymentFailureCode | null {
  if (!reason || reason.trim() === "") return null;

  const normalised = normaliseFailureReason(reason);
  const gateway = /^gateway:(.+)$/.exec(normalised);

  if (gateway) {
    return platformFailureCode(
      gateway[1],
      GATEWAY_FAILURE_CODES,
      "gateway_other",
    );
  }

  const receipt = /^receipt:(.+)$/.exec(normalised);

  if (receipt) {
    return platformFailureCode(
      receipt[1],
      RECEIPT_FAILURE_CODES,
      "receipt_blocked",
    );
  }

  return Object.hasOwn(EXACT_FAILURE_CODES, normalised)
    ? EXACT_FAILURE_CODES[normalised as keyof typeof EXACT_FAILURE_CODES]
    : "unknown";
}

export function paymentAttemptPhase(
  row: PaymentAttemptRow,
): PaymentAttemptPhase {
  if (row.status === "succeeded") return "succeeded";
  if (row.status === "canceled") return "canceled";
  if (row.status === "failed") return "failed";
  if (!row.providerPaymentId) return "created";

  return row.confirmationUrl ? "awaiting_provider" : "submitted";
}

export function paymentAttemptState(
  row: PaymentAttemptRow,
): PaymentAttemptState {
  const phase = paymentAttemptPhase(row);

  return {
    phase,
    isTerminal:
      phase === "succeeded" || phase === "canceled" || phase === "failed",
    providerPaymentId: row.providerPaymentId,
    confirmationUrl: row.confirmationUrl,
    failureReason: row.failureReason,
    failureCode: paymentFailureCode(row.failureReason),
    failureMessage: describeDecline(row.failureReason),
  };
}

function hasEnded(date: Date | null, now: Date): boolean {
  return date !== null && date.getTime() <= now.getTime();
}

/**
 * Turn a stored Subscription row and the clock into one named phase. This
 * never writes: `settleSubscriptions` is still the only clock writer. The
 * selector recognises the same end-of-period and end-of-dunning transitions so
 * a page read before settlement cannot disagree with the row it will become.
 *
 * A past-due row with no stored method is `past_due_no_payment_method` even
 * when it is also cancelling: the missing card is the actionable fact. An
 * `active_cancelling` row keeps `hasSavedPaymentMethod` explicit, because a
 * cancelling subscription with no card has nothing left to resume.
 */
export function subscriptionPhase(
  row: SubscriptionPhaseRow,
  { now, dunningDays }: SubscriptionPhaseConfig,
): SubscriptionPhase {
  const hasSavedPaymentMethod = Boolean(row.paymentMethodId);
  const dunningWindowEnded =
    row.status === "past_due" &&
    row.currentPeriodEnd !== null &&
    row.currentPeriodEnd.getTime() + dunningDays * DAY_MS <= now.getTime();

  let name: SubscriptionPhaseName;

  if (row.status === "canceled") {
    name = "canceled";
  } else if (row.status === "suspended" || dunningWindowEnded) {
    name = "suspended";
  } else if (row.status === "rebind_required") {
    name = "rebind_required";
  } else if (row.status === "incomplete") {
    name = "incomplete";
  } else if (row.status === "active") {
    name =
      row.cancelAtPeriodEnd && hasEnded(row.currentPeriodEnd, now)
        ? "canceled"
        : row.cancelAtPeriodEnd
          ? "active_cancelling"
          : "active";
  } else if (!hasSavedPaymentMethod) {
    name = "past_due_no_payment_method";
  } else if (row.cancelAtPeriodEnd) {
    name = "past_due_cancelling";
  } else {
    name = "past_due";
  }

  const isPastDue = name.startsWith("past_due");
  const accessEndsAt =
    name === "active" || name === "active_cancelling"
      ? row.currentPeriodEnd
      : isPastDue && row.currentPeriodEnd
        ? new Date(row.currentPeriodEnd.getTime() + dunningDays * DAY_MS)
        : null;

  return {
    name,
    status: row.status,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    hasSavedPaymentMethod,
    accessEndsAt,
    nextRetryAt: isPastDue ? row.nextRetryAt : null,
    isTest: row.isTest,
    failureReason: row.lastFailureReason,
    failureCode: paymentFailureCode(row.lastFailureReason),
  };
}

/** Why a cancelled-at-period-end row cannot start renewing again. */
export type ResumeSubscriptionReason =
  | "no_subscription"
  | "not_resumable"
  | "not_cancelled"
  | "no_payment_method"
  | "period_ended";

export type ResumeSubscriptionCheck =
  | { ok: true }
  | { ok: false; reason: ResumeSubscriptionReason };

/**
 * Whether the payer can turn automatic renewal back on, derived from the
 * named phase. Only a subscription that is still paid for can be resumed: a
 * cancelled or suspended one has no access left to renew, and a card-free one
 * has nothing to charge. A past-due row is resumable only while its dunning
 * window still grants access.
 *
 * The two clock-collapsed phases are admitted here so a page read that races
 * settlement keeps the pre-settlement answer ("the period ended") instead of
 * pretending the row was never cancelling.
 */
export function resumeCheck(
  phase: SubscriptionPhase,
  row: SubscriptionPhaseRow,
  now: Date,
  dunningDays: number,
): ResumeSubscriptionCheck {
  const clockCanceled = phase.name === "canceled" && row.status === "active";
  const clockSuspended =
    phase.name === "suspended" && row.status === "past_due";
  const resumable =
    phase.name === "active" ||
    phase.name === "active_cancelling" ||
    phase.name === "past_due" ||
    phase.name === "past_due_cancelling" ||
    phase.name === "past_due_no_payment_method" ||
    clockCanceled ||
    clockSuspended;

  if (!resumable) return { ok: false, reason: "not_resumable" };

  // The named phase already says a card is what is missing, whether or not a
  // cancellation flag is set.
  if (phase.name === "past_due_no_payment_method") {
    return { ok: false, reason: "no_payment_method" };
  }

  if (!row.cancelAtPeriodEnd) return { ok: false, reason: "not_cancelled" };

  // Resuming means charging this method again. Without one there is nothing
  // to charge, so the row simply runs out at the period end.
  if (!row.paymentMethodId) return { ok: false, reason: "no_payment_method" };

  if (row.status === "active") {
    if (hasEnded(row.currentPeriodEnd, now)) {
      return { ok: false, reason: "period_ended" };
    }

    return { ok: true };
  }

  // Past due: the paid period is over, but access lasts through the dunning
  // window. Outside it there is nothing left to resume.
  if (row.currentPeriodEnd) {
    const windowEnd = row.currentPeriodEnd.getTime() + dunningDays * DAY_MS;

    if (windowEnd <= now.getTime()) {
      return { ok: false, reason: "period_ended" };
    }
  }

  return { ok: true };
}

/** Statuses an Initial payment may never revive; activation owns the same set. */
const STOPPED_SUBSCRIPTION_STATUSES: SubscriptionStatus[] = [
  "canceled",
  "suspended",
  "rebind_required",
];

/** A fresh checkout resets every stored field except identity and creation. */
export type SubscriptionIncompletePatch = {
  planId: string;
  status: "incomplete";
  amountMinor: number;
  currency: string;
  interval: "month" | "year";
  intervalMonths: number;
  currentPeriodStart: null;
  currentPeriodEnd: null;
  periodIndex: number;
  cancelAtPeriodEnd: boolean;
  paymentMethodId: null;
  cardLast4: null;
  cardBrand: null;
  cardExpiryMonth: null;
  cardExpiryYear: null;
  consentId: null;
  pendingPlanId: null;
  retryCount: number;
  nextRetryAt: null;
  lastFailureReason: null;
  renewalClaimedAt: null;
  isTest: boolean;
  canceledAt: null;
  updatedAt: Date;
};

/**
 * A recovery checkout only records that intent. The plan terms move when its
 * payment actually succeeds, so an abandoned provider page cannot change what
 * the next dunning retry charges or what a refund is computed from.
 */
export type SubscriptionRecoveryCheckoutPatch = {
  updatedAt: Date;
};

/** A settled Initial payment writes the paid plan, period and retry trail. */
export type SubscriptionActivationPatch = {
  status: "active";
  planId: string;
  amountMinor: number;
  currency: string;
  interval: "month" | "year";
  intervalMonths: number;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  periodIndex: number;
  cancelAtPeriodEnd: boolean;
  paymentMethodId: string;
  cardLast4: string | null;
  cardBrand: string | null;
  cardExpiryMonth: number | null;
  cardExpiryYear: number | null;
  isTest: boolean;
  canceledAt: Date | null;
  pendingPlanId: null;
  retryCount: number;
  nextRetryAt: null;
  lastFailureReason: null;
  renewalClaimedAt: null;
  updatedAt: Date;
};

/** Cancelling at the period end only records the intent and its first clock. */
export type SubscriptionCancelRequestedPatch = {
  cancelAtPeriodEnd: true;
  canceledAt: Date;
  updatedAt: Date;
};

/** Stop access now: terminal status, no stored method, no retry bookkeeping. */
export type SubscriptionCancelNowPatch = {
  status: "canceled";
  cancelAtPeriodEnd: false;
  paymentMethodId: null;
  cardLast4: null;
  cardBrand: null;
  cardExpiryMonth: null;
  cardExpiryYear: null;
  nextRetryAt: null;
  lastFailureReason: null;
  renewalClaimedAt: null;
  canceledAt: Date;
  updatedAt: Date;
};

/** Resume clears the cancellation intent; the method and period stay put. */
export type SubscriptionResumePatch = {
  cancelAtPeriodEnd: false;
  canceledAt: null;
  updatedAt: Date;
};

/** Removing the method keeps the status and the access it already grants. */
export type SubscriptionPaymentMethodRemovedPatch = {
  paymentMethodId: null;
  cardLast4: null;
  cardBrand: null;
  cardExpiryMonth: null;
  cardExpiryYear: null;
  cancelAtPeriodEnd: true;
  canceledAt: Date;
  updatedAt: Date;
};

/** The clock settles a cancelling row at the period end and forgets the card. */
export type SubscriptionPeriodEndedPatch = {
  status: "canceled";
  paymentMethodId: null;
  cardLast4: null;
  cardBrand: null;
  cardExpiryMonth: null;
  cardExpiryYear: null;
  canceledAt: Date;
  updatedAt: Date;
};

/** The clock suspends a past-due row when its dunning window is over. */
export type SubscriptionDunningWindowEndedPatch = {
  status: "suspended";
  nextRetryAt: null;
  updatedAt: Date;
};

/**
 * Account cleanup writes a terminal row and forgets the method. It leaves the
 * retry trail alone on purpose: unlike cancel-now, the user row goes next.
 */
export type SubscriptionAccountDeletionCleanupPatch = {
  status: "canceled";
  cancelAtPeriodEnd: true;
  paymentMethodId: null;
  cardLast4: null;
  cardBrand: null;
  cardExpiryMonth: null;
  cardExpiryYear: null;
  canceledAt: Date;
  updatedAt: Date;
};

/** The start events a checkout and its Initial payment produce. */
export type SubscriptionStartEvent =
  | { type: "checkout_prepared"; plan: Plan; now: Date }
  | { type: "recovery_checkout_prepared"; plan: Plan; now: Date }
  | {
      type: "initial_payment_succeeded";
      now: Date;
      isTest: boolean;
      method: { id: string; card: ProviderCard | null };
      /** The plan the payment bought, resolved from its frozen amount. */
      plan: Plan | null;
      /** Never reuse a period index an earlier era's payment already owns. */
      periodIndexFloor?: number;
    };

/**
 * Every way a Subscription stops. The event names the fact that already
 * happened, never a button: cancellation at the period end is not the same
 * fact as the clock reaching the period end.
 */
export type SubscriptionStopEvent =
  | { type: "cancel_requested"; now: Date }
  | { type: "cancel_now"; now: Date }
  | { type: "resume_requested"; now: Date }
  | { type: "payment_method_removed"; now: Date }
  | { type: "period_ended"; now: Date }
  | { type: "dunning_window_ended"; now: Date }
  | { type: "account_deletion_cleanup"; now: Date };

export type SubscriptionEvent = SubscriptionStartEvent | SubscriptionStopEvent;

/** Named reasons an event is refused; a rejected transition writes nothing. */
export type SubscriptionRejection =
  | "no_subscription"
  | "already_active"
  | "already_stopped"
  | "recovery_required"
  | "not_recoverable"
  | "not_resumable"
  | "not_cancelled"
  | "no_payment_method"
  | "period_ended"
  | "not_due";

export type SubscriptionTransitionNext =
  | {
      phase: "incomplete";
      event: "checkout_prepared";
      patch: SubscriptionIncompletePatch;
    }
  | {
      phase: SubscriptionPhaseName;
      event: "recovery_checkout_prepared";
      patch: SubscriptionRecoveryCheckoutPatch;
    }
  | {
      phase: "active";
      event: "initial_payment_succeeded";
      patch: SubscriptionActivationPatch | Record<string, never>;
    }
  | {
      phase: SubscriptionPhaseName;
      event: "cancel_requested";
      patch: SubscriptionCancelRequestedPatch;
    }
  | {
      phase: "canceled";
      event: "cancel_now";
      patch: SubscriptionCancelNowPatch;
    }
  | {
      phase: SubscriptionPhaseName;
      event: "resume_requested";
      patch: SubscriptionResumePatch;
    }
  | {
      phase: SubscriptionPhaseName;
      event: "payment_method_removed";
      patch: SubscriptionPaymentMethodRemovedPatch;
    }
  | {
      phase: "canceled";
      event: "period_ended";
      patch: SubscriptionPeriodEndedPatch;
    }
  | {
      phase: "suspended";
      event: "dunning_window_ended";
      patch: SubscriptionDunningWindowEndedPatch;
    }
  | {
      phase: "canceled";
      event: "account_deletion_cleanup";
      patch: SubscriptionAccountDeletionCleanupPatch;
    };

export type SubscriptionTransition = TransitionOutcome<
  SubscriptionTransitionNext,
  SubscriptionRejection
>;

export type SubscriptionTransitionInput = {
  row: SubscriptionRow | null;
  event: SubscriptionEvent;
  /** The window the selector uses to name a clock-settled phase. */
  dunningDays: number;
};

function incompleteSubscriptionPatch(
  plan: Plan,
  now: Date,
): SubscriptionIncompletePatch {
  return {
    planId: plan.id,
    status: "incomplete",
    amountMinor: plan.amountMinor,
    currency: plan.currency,
    interval: plan.interval,
    intervalMonths: plan.intervalMonths,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    paymentMethodId: null,
    cardLast4: null,
    cardBrand: null,
    cardExpiryMonth: null,
    cardExpiryYear: null,
    consentId: null,
    pendingPlanId: null,
    retryCount: 0,
    nextRetryAt: null,
    lastFailureReason: null,
    renewalClaimedAt: null,
    isTest: false,
    canceledAt: null,
    updatedAt: now,
  };
}

/**
 * The one Subscription transition. It reads the stored row and one event that
 * already happened, and returns either the next named phase with the exact
 * columns to write, or a named rejection. Persistence applies the patch and
 * keeps its conditional guard.
 *
 * `past_due` is deliberately split: a recovery checkout only moves the plan
 * terms so the dunning access and the stored method survive an abandoned
 * provider page, while a settled payment starts the paid period now.
 */
export function transitionSubscription({
  row,
  event,
  dunningDays,
}: SubscriptionTransitionInput): SubscriptionTransition {
  switch (event.type) {
    case "checkout_prepared": {
      if (row?.status === "active") return rejected("already_active");
      if (row?.status === "past_due") return rejected("recovery_required");

      const next: SubscriptionTransitionNext = {
        phase: "incomplete",
        event: "checkout_prepared",
        patch: incompleteSubscriptionPatch(event.plan, event.now),
      };

      return applied(next);
    }

    case "recovery_checkout_prepared": {
      if (!row) return rejected("no_subscription");
      if (row.status !== "past_due") return rejected("not_recoverable");

      // The plan was only chosen here. Its terms move when the payment that
      // pays for it succeeds, so an abandoned provider page is a no-op.
      const patch: SubscriptionRecoveryCheckoutPatch = {
        updatedAt: event.now,
      };
      const phase = subscriptionPhase(
        { ...row, ...patch },
        { now: event.now, dunningDays },
      );
      const next: SubscriptionTransitionNext = {
        phase: phase.name,
        event: "recovery_checkout_prepared",
        patch,
      };

      return applied(next);
    }

    case "initial_payment_succeeded": {
      if (!row) return rejected("no_subscription");
      if (STOPPED_SUBSCRIPTION_STATUSES.includes(row.status)) {
        return rejected("already_stopped");
      }

      // A duplicate return-page load must not extend the period twice.
      if (row.status === "active") {
        const next: SubscriptionTransitionNext = {
          phase: "active",
          event: "initial_payment_succeeded",
          patch: {},
        };

        return applied(next);
      }

      // The plan the payment bought, not the row's pre-checkout terms: a
      // recovery checkout leaves the subscription untouched until this moment.
      const plan = event.plan;
      const intervalMonths = plan?.intervalMonths ?? (row.intervalMonths || 1);
      // A stop recorded on an unpaid checkout must survive its late success.
      // A past-due payer who completes a recovery checkout is re-subscribing,
      // so that path clears the intent as before.
      const keepCancellation =
        row.status === "incomplete" && row.cancelAtPeriodEnd;
      const periodStart = event.now;
      const periodEnd = addMonthsClamped(periodStart, intervalMonths);
      const card = event.method.card;
      const next: SubscriptionTransitionNext = {
        phase: "active",
        event: "initial_payment_succeeded",
        patch: {
          status: "active",
          planId: plan?.id ?? row.planId,
          amountMinor: plan?.amountMinor ?? row.amountMinor,
          currency: plan?.currency ?? row.currency,
          interval: plan?.interval ?? row.interval,
          intervalMonths,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          // Keep the checkout era's monotonic index: resetting it to 0 would
          // collide with the previous subscription's idempotency keys.
          periodIndex: Math.max(row.periodIndex, event.periodIndexFloor ?? 0),
          cancelAtPeriodEnd: keepCancellation,
          paymentMethodId: event.method.id,
          cardLast4: card?.last4 ?? null,
          cardBrand: card?.brand ?? null,
          cardExpiryMonth: card?.expiryMonth ?? null,
          cardExpiryYear: card?.expiryYear ?? null,
          isTest: event.isTest,
          canceledAt: keepCancellation ? (row.canceledAt ?? event.now) : null,
          pendingPlanId: null,
          retryCount: 0,
          nextRetryAt: null,
          lastFailureReason: null,
          renewalClaimedAt: null,
          updatedAt: event.now,
        },
      };

      return applied(next);
    }

    case "cancel_requested": {
      if (!row) return rejected("no_subscription");

      const patch: SubscriptionCancelRequestedPatch = {
        cancelAtPeriodEnd: true,
        canceledAt: row.canceledAt ?? event.now,
        updatedAt: event.now,
      };

      // Cancelling at the period end only records intent, so every existing
      // row can carry it. An active or past-due row becomes its named
      // cancelling phase; a terminal, suspended, rebind-required or unpaid
      // checkout row keeps its phase and simply stops renewing. Nothing is
      // revived, and repeating the event reuses the stored cancellation time.
      return applied({
        phase: phaseAfterPatch(row, patch, event.now, dunningDays),
        event: "cancel_requested",
        patch,
      });
    }

    case "cancel_now": {
      if (!row) return rejected("no_subscription");

      // Repeating a stop is harmless: the row and its consent are already
      // terminal, so the adapter writes nothing.
      if (row.status === "canceled") return rejected("already_stopped");

      const patch: SubscriptionCancelNowPatch = {
        status: "canceled",
        cancelAtPeriodEnd: false,
        paymentMethodId: null,
        cardLast4: null,
        cardBrand: null,
        cardExpiryMonth: null,
        cardExpiryYear: null,
        nextRetryAt: null,
        lastFailureReason: null,
        renewalClaimedAt: null,
        canceledAt: row.canceledAt ?? event.now,
        updatedAt: event.now,
      };

      return applied({ phase: "canceled", event: "cancel_now", patch });
    }

    case "resume_requested": {
      if (!row) return rejected("no_subscription");

      const phase = subscriptionPhase(row, {
        now: event.now,
        dunningDays,
      });
      const check = resumeCheck(phase, row, event.now, dunningDays);

      if (!check.ok) return rejected(check.reason);

      const patch: SubscriptionResumePatch = {
        cancelAtPeriodEnd: false,
        canceledAt: null,
        updatedAt: event.now,
      };

      return applied({
        phase: phaseAfterPatch(row, patch, event.now, dunningDays),
        event: "resume_requested",
        patch,
      });
    }

    case "payment_method_removed": {
      if (!row) return rejected("no_subscription");

      const patch: SubscriptionPaymentMethodRemovedPatch = {
        paymentMethodId: null,
        cardLast4: null,
        cardBrand: null,
        cardExpiryMonth: null,
        cardExpiryYear: null,
        cancelAtPeriodEnd: true,
        canceledAt: row.canceledAt ?? event.now,
        updatedAt: event.now,
      };

      // Removing the method can only make a charge less likely, so it is safe
      // on any row, including one whose card was already removed.
      return applied({
        phase: phaseAfterPatch(row, patch, event.now, dunningDays),
        event: "payment_method_removed",
        patch,
      });
    }

    case "period_ended": {
      if (!row) return rejected("no_subscription");
      if (row.status !== "active") return rejected("not_due");
      if (!row.cancelAtPeriodEnd) return rejected("not_cancelled");

      // The same inclusive boundary as the settlement update: the period is
      // over at the exact instant its end equals the clock.
      if (
        !row.currentPeriodEnd ||
        row.currentPeriodEnd.getTime() > event.now.getTime()
      ) {
        return rejected("not_due");
      }

      const patch: SubscriptionPeriodEndedPatch = {
        status: "canceled",
        paymentMethodId: null,
        cardLast4: null,
        cardBrand: null,
        cardExpiryMonth: null,
        cardExpiryYear: null,
        canceledAt: row.canceledAt ?? event.now,
        updatedAt: event.now,
      };

      return applied({ phase: "canceled", event: "period_ended", patch });
    }

    case "dunning_window_ended": {
      if (!row) return rejected("no_subscription");
      if (row.status !== "past_due") return rejected("not_due");

      // Suspension at or after the period end plus the dunning window,
      // matching the settlement update's threshold.
      if (
        !row.currentPeriodEnd ||
        row.currentPeriodEnd.getTime() + dunningDays * DAY_MS >
          event.now.getTime()
      ) {
        return rejected("not_due");
      }

      const patch: SubscriptionDunningWindowEndedPatch = {
        status: "suspended",
        nextRetryAt: null,
        updatedAt: event.now,
      };

      return applied({
        phase: "suspended",
        event: "dunning_window_ended",
        patch,
      });
    }

    case "account_deletion_cleanup": {
      if (!row) return rejected("no_subscription");

      const patch: SubscriptionAccountDeletionCleanupPatch = {
        status: "canceled",
        cancelAtPeriodEnd: true,
        paymentMethodId: null,
        cardLast4: null,
        cardBrand: null,
        cardExpiryMonth: null,
        cardExpiryYear: null,
        canceledAt: row.canceledAt ?? event.now,
        updatedAt: event.now,
      };

      return applied({
        phase: "canceled",
        event: "account_deletion_cleanup",
        patch,
      });
    }
  }
}

function phaseAfterPatch(
  row: SubscriptionRow,
  patch: Partial<SubscriptionPhaseRow>,
  now: Date,
  dunningDays: number,
): SubscriptionPhaseName {
  return subscriptionPhase({ ...row, ...patch }, { now, dunningDays }).name;
}

export async function getSubscriptionForUser(
  userId: string,
): Promise<SubscriptionRow | null> {
  const [row] = await db
    .select()
    .from(subscription)
    .where(eq(subscription.userId, userId))
    .limit(1);

  return row ?? null;
}

/**
 * Record the payer's choice for the next period. Nothing is charged and the
 * current plan, amount and period stay exactly as they are: the renewal pass
 * charges the pending plan only when the next period actually starts. The
 * conditional update refuses a row that is not active or is already
 * cancelling, so a scheduled downgrade cannot revive a stopped subscription.
 */
export async function schedulePlanChange(
  userId: string,
  planId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await db
    .update(subscription)
    .set({ pendingPlanId: planId, updatedAt: now })
    .where(
      and(
        eq(subscription.userId, userId),
        eq(subscription.status, "active"),
        eq(subscription.cancelAtPeriodEnd, false),
      ),
    )
    .run();

  return updated.changes > 0;
}

/** Forget a scheduled change; the current plan keeps renewing. */
export async function clearPendingPlanChange(
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const [existing] = await db
    .select({ pendingPlanId: subscription.pendingPlanId })
    .from(subscription)
    .where(
      and(eq(subscription.userId, userId), eq(subscription.status, "active")),
    )
    .limit(1);

  if (!existing?.pendingPlanId) return false;

  await db
    .update(subscription)
    .set({ pendingPlanId: null, updatedAt: now })
    .where(
      and(eq(subscription.userId, userId), eq(subscription.status, "active")),
    )
    .run();

  return true;
}

export async function getSubscriptionById(
  subscriptionId: string,
): Promise<SubscriptionRow | null> {
  const [row] = await db
    .select()
    .from(subscription)
    .where(eq(subscription.id, subscriptionId))
    .limit(1);

  return row ?? null;
}

export async function getPaymentById(
  paymentId: string,
): Promise<PaymentRow | null> {
  const [row] = await db
    .select()
    .from(payment)
    .where(eq(payment.id, paymentId))
    .limit(1);

  return row ?? null;
}

/**
 * A payment is readable only by the user it belongs to. The return page uses
 * the same lookup: a link carrying someone else's identifier is not found,
 * not merely forbidden, so it reveals nothing.
 */
export async function getPaymentForUser(
  paymentId: string,
  userId: string,
): Promise<PaymentRow | null> {
  const [row] = await db
    .select()
    .from(payment)
    .where(and(eq(payment.id, paymentId), eq(payment.userId, userId)))
    .limit(1);

  return row ?? null;
}

export type SubscriptionUpdate = Partial<
  Omit<typeof subscription.$inferInsert, "id" | "userId">
>;

export async function updateSubscription(
  subscriptionId: string,
  values: SubscriptionUpdate,
): Promise<void> {
  await db
    .update(subscription)
    .set(values)
    .where(eq(subscription.id, subscriptionId));
}

function subscriptionForUserInTx(
  tx: BillingTransaction,
  userId: string,
): SubscriptionRow | null {
  const [row] = tx
    .select()
    .from(subscription)
    .where(eq(subscription.userId, userId))
    .limit(1)
    .all();

  return row ?? null;
}

/**
 * Revoke every open autopayment consent and clear the audit pointer inside the
 * caller's transaction. The stop paths write the subscription and revoke in
 * one synchronous SQLite transaction, so a concurrent resume can never land
 * between them and leave auto-renew enabled with no consent.
 */
export function revokeAutopaymentConsentTx(
  tx: BillingTransaction,
  userId: string,
  channel: string,
  at: Date,
): void {
  const revoked = tx
    .update(consent)
    .set({ revokedAt: at, revocationChannel: channel })
    .where(
      and(
        eq(consent.userId, userId),
        eq(consent.kind, "autopayment"),
        isNull(consent.revokedAt),
      ),
    )
    .run();

  tx.update(subscription)
    .set({ consentId: null })
    .where(
      and(eq(subscription.userId, userId), isNotNull(subscription.consentId)),
    )
    .run();

  transitionLog({
    machine: "consent",
    from: "open",
    event: "autopayment_revoked",
    to: revoked.changes > 0 ? "revoked" : "open",
    outcome: revoked.changes > 0 ? "applied" : "rejected",
    ...(revoked.changes > 0 ? {} : { reason: "no_open_consent" }),
  });
}

/**
 * Stop the next automatic charge while the paid period runs out. The status
 * stays `active` so access and the saved card are untouched; settlement
 * flips the row to `canceled` and forgets the card when the period ends.
 * There is no provider call, because the provider has no cancellation
 * endpoint. The write and the consent revocation share one transaction.
 */
export async function cancelAtPeriodEnd(
  userId: string,
  now: Date = new Date(),
): Promise<SubscriptionRow | null> {
  return db.transaction(
    (tx) => {
      const row = subscriptionForUserInTx(tx, userId);

      if (!row) {
        transitionLog({
          machine: "subscription",
          from: "none",
          event: "cancel_requested",
          to: "none",
          outcome: "rejected",
          reason: "no_subscription",
        });

        return null;
      }

      const { dunningDays } = billingConfig();
      const phase = subscriptionPhase(row, { now, dunningDays });
      const outcome = transitionSubscription({
        row,
        event: { type: "cancel_requested", now },
        dunningDays,
      });

      if (!outcome.applied) {
        transitionLog({
          machine: "subscription",
          from: phase.name,
          event: "cancel_requested",
          to: phase.name,
          outcome: "rejected",
          reason: outcome.reason,
        });

        // Defensive only: the machine refuses a missing row, which this adapter
        // has already answered with null. Every existing row records the intent.
        return row;
      }

      const written = tx
        .update(subscription)
        .set(outcome.next.patch)
        .where(
          and(
            eq(subscription.id, row.id),
            // A concurrent stop already recorded the same intent.
            eq(subscription.cancelAtPeriodEnd, false),
          ),
        )
        .run();

      if (written.changes !== 1) {
        return subscriptionForUserInTx(tx, userId) ?? row;
      }

      revokeAutopaymentConsentTx(tx, userId, "account", now);

      transitionLog({
        machine: "subscription",
        from: phase.name,
        event: "cancel_requested",
        to: outcome.next.phase,
        outcome: "applied",
      });

      return { ...row, ...outcome.next.patch };
    },
    { behavior: "immediate" },
  );
}

/**
 * The stored-row entry point the billing action asks before it records the
 * fresh consent. It derives the phase with the live dunning window and asks
 * the same pure check the transition uses, so the page, the route and the
 * machine cannot disagree about whether a subscription is resumable.
 */
export function resumeSubscriptionCheck(
  row: SubscriptionRow,
  now: Date = new Date(),
): ResumeSubscriptionCheck {
  const { dunningDays } = billingConfig();
  const phase = subscriptionPhase(row, { now, dunningDays });

  return resumeCheck(phase, row, now, dunningDays);
}

export type ResumeSubscriptionOutcome =
  | { status: "resumed"; subscription: SubscriptionRow }
  | { status: ResumeSubscriptionReason };

/**
 * Undo a cancellation that has not taken effect yet: clear the flag and the
 * cancellation timestamp so the next renewal charges the stored method. The
 * caller records a fresh autopayment consent first, because cancellation
 * revoked the old one; it is written to `consentId` as the current
 * authorisation. Repeating the action is harmless: the guard reports
 * `not_cancelled` before anything is written.
 */
function resumeRejectionReason(
  reason: SubscriptionRejection,
): ResumeSubscriptionReason {
  switch (reason) {
    case "not_resumable":
    case "not_cancelled":
    case "no_payment_method":
    case "period_ended":
      return reason;
    default:
      return "not_resumable";
  }
}

export async function resumeSubscription(
  userId: string,
  consentId: string | null = null,
  now: Date = new Date(),
): Promise<ResumeSubscriptionOutcome> {
  return db.transaction(
    (tx) => {
      const row = subscriptionForUserInTx(tx, userId);

      if (!row) {
        transitionLog({
          machine: "subscription",
          from: "none",
          event: "resume_requested",
          to: "none",
          outcome: "rejected",
          reason: "no_subscription",
        });

        return { status: "no_subscription" };
      }

      const { dunningDays } = billingConfig();
      const phase = subscriptionPhase(row, { now, dunningDays });
      const outcome = transitionSubscription({
        row,
        event: { type: "resume_requested", now },
        dunningDays,
      });

      if (!outcome.applied) {
        transitionLog({
          machine: "subscription",
          from: phase.name,
          event: "resume_requested",
          to: phase.name,
          outcome: "rejected",
          reason: outcome.reason,
        });

        return { status: resumeRejectionReason(outcome.reason) };
      }

      // The fresh consent is evidence of what the payer authorised, not machine
      // state, so the adapter adds the pointer to the transition's patch.
      const patch = {
        ...outcome.next.patch,
        ...(consentId ? { consentId } : {}),
      };

      const written = tx
        .update(subscription)
        .set(patch)
        .where(
          and(
            eq(subscription.id, row.id),
            // Only the state the transition was derived from may be resumed.
            eq(subscription.cancelAtPeriodEnd, true),
          ),
        )
        .run();

      if (written.changes !== 1) {
        return { status: "not_cancelled" };
      }

      transitionLog({
        machine: "subscription",
        from: phase.name,
        event: "resume_requested",
        to: outcome.next.phase,
        outcome: "applied",
      });

      return { status: "resumed", subscription: { ...row, ...patch } };
    },
    { behavior: "immediate" },
  );
}

/**
 * Forget the stored method and its masked summary. The identifier is what
 * makes a repeat charge possible, so clearing it disables autopayments
 * without any provider call. Access continues to the period end through
 * `cancelAtPeriodEnd`; a row that is already canceled or card-free is left
 * in the same harmless state.
 */
export async function removePaymentMethod(
  userId: string,
  now: Date = new Date(),
): Promise<SubscriptionRow | null> {
  return db.transaction(
    (tx) => {
      const row = subscriptionForUserInTx(tx, userId);

      if (!row) {
        transitionLog({
          machine: "subscription",
          from: "none",
          event: "payment_method_removed",
          to: "none",
          outcome: "rejected",
          reason: "no_subscription",
        });

        return null;
      }

      const { dunningDays } = billingConfig();
      const phase = subscriptionPhase(row, { now, dunningDays });
      const outcome = transitionSubscription({
        row,
        event: { type: "payment_method_removed", now },
        dunningDays,
      });

      if (!outcome.applied) {
        transitionLog({
          machine: "subscription",
          from: phase.name,
          event: "payment_method_removed",
          to: phase.name,
          outcome: "rejected",
          reason: outcome.reason,
        });

        return row;
      }

      tx.update(subscription)
        .set(outcome.next.patch)
        .where(eq(subscription.id, row.id))
        .run();
      revokeAutopaymentConsentTx(tx, userId, "account", now);

      transitionLog({
        machine: "subscription",
        from: phase.name,
        event: "payment_method_removed",
        to: outcome.next.phase,
        outcome: "applied",
      });

      return { ...row, ...outcome.next.patch };
    },
    { behavior: "immediate" },
  );
}

export type AccountDeletionCheck =
  | { allowed: true }
  | { allowed: false; message: string };

export type AccountDeletionPhase =
  | { kind: "blocked_entitled"; message: string }
  | { kind: "cleanup_required"; subscription: SubscriptionRow }
  | { kind: "deletable" };

export function accountDeletionBlockedMessage(periodEnd: Date | null): string {
  if (!periodEnd) {
    return "У вас есть активная подписка Про. Отмените её перед удалением аккаунта.";
  }

  return (
    "Доступ Про действует до " +
    formatRuDate(periodEnd) +
    ". Отмените подписку или дождитесь её окончания, прежде чем удалять аккаунт."
  );
}

/**
 * The account-deletion gate, derived from the subscription row and whether it
 * grants access right now.
 *
 * An entitled subscription blocks deletion: deleting the user would cascade
 * the subscription away while the stored method stayed chargeable at the
 * provider. A row that grants nothing asks for cleanup first, and no row at
 * all is already deletable because there is no autopayment evidence to revoke.
 */
export function accountDeletionPhase(
  row: SubscriptionRow | null,
  entitlement: EntitlementPhase | boolean,
): AccountDeletionPhase {
  // The phase is the authority: active, grace and dunning grant access, while
  // test_denied and denied do not. A boolean is accepted for a caller that has
  // already made the entitlement decision.
  const entitled =
    typeof entitlement === "boolean"
      ? entitlement
      : entitlementGrantsAccess(entitlement);

  if (entitled) {
    return {
      kind: "blocked_entitled",
      message: accountDeletionBlockedMessage(row?.currentPeriodEnd ?? null),
    };
  }

  if (row) return { kind: "cleanup_required", subscription: row };

  return { kind: "deletable" };
}

/**
 * The guard the account flow asks before removing the user row.
 *
 * The gate decides, and the cleanup transition supplies the exact columns:
 * cancel the row, forget the method and its masked summary, reuse the stored
 * cancellation time, and revoke the autopayment consent with the
 * "account-deletion" channel. The retry trail is deliberately left alone
 * (unlike cancel-now): the user row goes next and the subscription is already
 * terminal.
 */
export async function prepareAccountDeletion(
  userId: string,
  now: Date = new Date(),
): Promise<AccountDeletionCheck> {
  const config = billingConfig();
  const gateFor = (row: SubscriptionRow | null): AccountDeletionPhase =>
    accountDeletionPhase(
      row,
      entitlementPhase(row, now, {
        allowTestPayments: config.allowTestPayments,
        dunningDays: config.dunningDays,
        graceMs: config.entitlementGraceMinutes * 60_000,
      }),
    );

  // The cheap gate first; only a row that needs cleanup pays for a write
  // transaction. The transaction re-reads and re-gates so an activation that
  // landed meanwhile cannot be overwritten.
  const initialGate = gateFor(await getSubscriptionForUser(userId));

  if (initialGate.kind === "blocked_entitled") {
    transitionLog({
      machine: "subscription",
      from: "none",
      event: "account_deletion_cleanup",
      to: "none",
      outcome: "rejected",
      reason: "blocked_entitled",
    });

    return { allowed: false, message: initialGate.message };
  }

  if (initialGate.kind === "deletable") return { allowed: true };

  return db.transaction(
    (tx) => {
      const row = subscriptionForUserInTx(tx, userId);

      if (!row) return { allowed: true };

      const gate = gateFor(row);
      const phase = subscriptionPhase(row, {
        now,
        dunningDays: config.dunningDays,
      });

      if (gate.kind === "blocked_entitled") {
        transitionLog({
          machine: "subscription",
          from: phase.name,
          event: "account_deletion_cleanup",
          to: phase.name,
          outcome: "rejected",
          reason: "blocked_entitled",
        });

        return { allowed: false, message: gate.message };
      }

      if (gate.kind === "deletable") return { allowed: true };

      const outcome = transitionSubscription({
        row,
        event: { type: "account_deletion_cleanup", now },
        dunningDays: config.dunningDays,
      });

      if (outcome.applied) {
        tx.update(subscription)
          .set(outcome.next.patch)
          .where(eq(subscription.id, row.id))
          .run();
        revokeAutopaymentConsentTx(tx, userId, "account-deletion", now);
        transitionLog({
          machine: "subscription",
          from: phase.name,
          event: "account_deletion_cleanup",
          to: outcome.next.phase,
          outcome: "applied",
        });
      }

      return { allowed: true };
    },
    { behavior: "immediate" },
  );
}

/** The transaction handle better-sqlite3 hands a synchronous callback. */
export type BillingTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];

export type PrepareIncompleteSubscriptionInput = {
  userId: string;
  plan: Plan;
  /** Used only to name the phase the transition reports in its log. */
  dunningDays: number;
  now?: Date;
};

/**
 * The Subscription a checkout is about to pay for: create it, or reset an
 * old cancelled/incomplete row to incomplete with the current catalogue
 * price. The transition owns the policy and the exact patch; this adapter
 * writes it inside the checkout transaction, so the price written here and
 * the pending payment row it produces are one atomic step.
 *
 * An active subscription is the caller's responsibility: checkout refuses
 * before this. A past-due row has live dunning access to protect, so checkout
 * uses `prepareRecoverySubscription` instead of resetting it here.
 *
 * A restart on an existing row gets a `periodIndex` above every index the
 * previous life wrote. Renewal idempotency keys and attempt lookups use it, so
 * reusing 0 would make the old era's keys collide with the new one.
 */
function nextCheckoutPeriodIndex(
  tx: BillingTransaction,
  existing: SubscriptionRow,
): number {
  const [highest] = tx
    .select({ value: max(payment.periodIndex) })
    .from(payment)
    .where(eq(payment.subscriptionId, existing.id))
    .all();

  return Math.max(existing.periodIndex, highest?.value ?? 0) + 1;
}

export function prepareIncompleteSubscription(
  tx: BillingTransaction,
  {
    userId,
    plan,
    dunningDays,
    now = new Date(),
  }: PrepareIncompleteSubscriptionInput,
): SubscriptionRow {
  const existing = tx
    .select()
    .from(subscription)
    .where(eq(subscription.userId, userId))
    .limit(1)
    .get();

  const outcome = transitionSubscription({
    row: existing ?? null,
    event: { type: "checkout_prepared", plan, now },
    dunningDays,
  });

  if (!outcome.applied || outcome.next.event !== "checkout_prepared") {
    throw new Error(
      "checkout_prepared refused: " +
        (outcome.applied ? outcome.next.event : outcome.reason),
    );
  }

  const patch: SubscriptionIncompletePatch = existing
    ? {
        ...outcome.next.patch,
        periodIndex: nextCheckoutPeriodIndex(tx, existing),
      }
    : outcome.next.patch;

  const row: SubscriptionRow = {
    id: existing?.id ?? randomUUID(),
    userId,
    createdAt: existing?.createdAt ?? now,
    ...patch,
  };

  if (existing) {
    tx.update(subscription)
      .set(patch)
      .where(eq(subscription.id, existing.id))
      .run();
  } else {
    tx.insert(subscription).values(row).run();
  }

  transitionLog({
    machine: "subscription",
    from: existing
      ? subscriptionPhase(existing, { now, dunningDays }).name
      : "none",
    event: "checkout_prepared",
    to: outcome.next.phase,
    outcome: "applied",
  });

  return row;
}

export type PrepareRecoverySubscriptionInput = {
  existing: SubscriptionRow;
  plan: Plan;
  /** Used only to name the phase the transition reports in its log. */
  dunningDays: number;
  now?: Date;
};

/**
 * Record the payer's intent to recover a past-due subscription without
 * changing anything that grants access or costs money. The plan terms move
 * only when the new payment succeeds (activation resolves the plan from the
 * frozen amount); the status, the paid period, the stored method, the retry
 * ladder and any pending cancellation stay exactly as they were. An abandoned
 * provider page therefore costs the payer nothing: the old card, its price and
 * the rest of the dunning window are still there when they come back.
 *
 * Synchronous and transaction-scoped like its incomplete sibling, so the
 * intent and the pending payment row it produces are one atomic step.
 */
export function prepareRecoverySubscription(
  tx: BillingTransaction,
  {
    existing,
    plan,
    dunningDays,
    now = new Date(),
  }: PrepareRecoverySubscriptionInput,
): SubscriptionRow {
  const outcome = transitionSubscription({
    row: existing,
    event: { type: "recovery_checkout_prepared", plan, now },
    dunningDays,
  });

  if (!outcome.applied || outcome.next.event !== "recovery_checkout_prepared") {
    throw new Error(
      "recovery_checkout_prepared refused: " +
        (outcome.applied ? outcome.next.event : outcome.reason),
    );
  }

  tx.update(subscription)
    .set(outcome.next.patch)
    .where(eq(subscription.id, existing.id))
    .run();

  transitionLog({
    machine: "subscription",
    from: subscriptionPhase(existing, { now, dunningDays }).name,
    event: "recovery_checkout_prepared",
    to: outcome.next.phase,
    outcome: "applied",
  });

  return { ...existing, ...outcome.next.patch };
}

/** The fields the settlement decision reads; a full SubscriptionRow fits. */
export type SettlementRow = Pick<
  SubscriptionRow,
  "id" | "status" | "cancelAtPeriodEnd" | "currentPeriodEnd"
>;

/**
 * The two clock-driven Subscription events, named as a decision:
 *
 * - a cancelling Subscription whose paid period has ended is `settle_cancelled`;
 * - a past-due Subscription whose dunning window has ended is
 *   `settle_suspended`;
 * - every other row is left alone.
 *
 * Both boundaries are inclusive and match the bulk update exactly, so a page
 * read that races the tick names the same outcome the tick will write.
 */
export type SettlementDecision =
  | { kind: "settle_cancelled"; subscriptionId: string }
  | { kind: "settle_suspended"; subscriptionId: string }
  | { kind: "none" };

export function settlementDecision(
  row: SettlementRow,
  now: Date,
  dunningDays: number,
): SettlementDecision {
  if (
    row.status === "active" &&
    row.cancelAtPeriodEnd &&
    row.currentPeriodEnd !== null &&
    row.currentPeriodEnd.getTime() <= now.getTime()
  ) {
    return { kind: "settle_cancelled", subscriptionId: row.id };
  }

  if (
    row.status === "past_due" &&
    row.currentPeriodEnd !== null &&
    row.currentPeriodEnd.getTime() + dunningDays * DAY_MS <= now.getTime()
  ) {
    return { kind: "settle_suspended", subscriptionId: row.id };
  }

  return { kind: "none" };
}

/**
 * Move rows whose outcome the clock decides: a cancelled-at-period-end
 * subscription becomes canceled when the period ends, and a past-due one
 * becomes suspended when the dunning window is over. Called lazily when
 * billing state is read and by the periodic tick later.
 *
 * The two conditional updates stay the single writer: `settlementDecision`
 * is the same policy expressed per row, and the tests pin the two to each
 * other at the exact boundaries. The suspended branch keeps `returning()` so
 * the notice is sent once per real transition.
 */
export async function settleSubscriptions(now = new Date()): Promise<number> {
  const config = billingConfig();

  const canceled = await db
    .update(subscription)
    .set({
      status: "canceled",
      // The period ended: forget the identifier that could repeat a charge.
      // The consent is already revoked, and resume is impossible now.
      paymentMethodId: null,
      cardLast4: null,
      cardBrand: null,
      cardExpiryMonth: null,
      cardExpiryYear: null,
      canceledAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(subscription.status, "active"),
        eq(subscription.cancelAtPeriodEnd, true),
        isNotNull(subscription.currentPeriodEnd),
        lte(subscription.currentPeriodEnd, now),
      ),
    )
    .run();

  const dunningThreshold = new Date(
    now.getTime() - config.dunningDays * DAY_MS,
  );

  // `returning()` identifies exactly the rows this pass suspended, so the
  // notice is sent for a real transition rather than for every past-due row.
  const suspended = await db
    .update(subscription)
    .set({ status: "suspended", nextRetryAt: null, updatedAt: now })
    .where(
      and(
        eq(subscription.status, "past_due"),
        isNotNull(subscription.currentPeriodEnd),
        lte(subscription.currentPeriodEnd, dunningThreshold),
      ),
    )
    .returning();

  const settled = canceled.changes + suspended.length;

  if (canceled.changes > 0) {
    transitionLog({
      machine: "settlement",
      from: "active_cancelling",
      event: "period_ended",
      to: "canceled",
      outcome: "applied",
    });
  }

  if (settled > 0) {
    billingLog("subscription.settled", {
      canceled: canceled.changes,
      suspended: suspended.length,
    });
  }

  // The clock ended access. The notice says so, and its own marker keeps a
  // repeated settle (page read plus tick) from sending twice. Each row is an
  // independent message, so a few sends may overlap within the mailer's budget.
  await mapWithConcurrency(
    suspended,
    SETTLEMENT_NOTICE_CONCURRENCY,
    async (row) => {
      transitionLog({
        machine: "settlement",
        from: "past_due",
        event: "dunning_window_ended",
        to: "suspended",
        outcome: "applied",
      });
      await sendSubscriptionSuspendedEmail(row, now);
    },
  );

  return settled;
}

export type BillingPlanView = {
  id: string;
  name: string;
  amountMinor: number;
  currency: string;
  interval: "month" | "year";
  intervalMonths: number;
  /** Pre-formatted for the page, which must not import the plan catalogue. */
  priceLabel: string;
  intervalLabel: string;
};

export type BillingCardView = {
  last4: string | null;
  brand: string | null;
  expiryMonth: number | null;
  expiryYear: number | null;
};

export type BillingPaymentSummary = {
  id: string;
  kind: PaymentKind;
  /** The stored status, kept for the existing history labels. */
  status: PaymentStatus;
  /** The provider-facing phase derived from that row. */
  phase: PaymentAttemptPhase;
  failureReason: string | null;
  failureCode: PaymentFailureCode | null;
  amountMinor: number;
  currency: string;
  isTest: boolean;
  createdAt: string;
};

export type BillingRefundSummary = {
  id: string;
  paymentId: string;
  status: PaymentStatus;
  /** Pending unsent, pending sent, settled or a provider disagreement. */
  phase: RefundPhaseName;
  amountMinor: number;
  currency: string;
  createdAt: string;
};

/**
 * Everything the billing pages render, already serialisable: no Date, no
 * Drizzle row, no plan catalogue. The page decides layout, never entitlement.
 */
export type BillingPageState = {
  plan: BillingPlanView | null;
  /** The one named phase the page renders from; "free" means no row. */
  phase: SubscriptionPhaseName | "free";
  /** The stored status, kept for the page's existing badge text. */
  status: SubscriptionStatus | "free";
  hasSavedPaymentMethod: boolean;
  amountMinor: number | null;
  currency: string;
  /**
   * When the next charge is due: the period end while active, or the
   * scheduled retry while past due. Null when nothing is scheduled.
   */
  nextChargeAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  card: BillingCardView | null;
  isTest: boolean;
  /**
   * Paid access now. Derived from the Entitlements map, so the page's "paid vs
   * free" decision and the feature gates cannot disagree.
   */
  hasProAccess: boolean;
  /** The plan chosen for the next period, if the payer scheduled a change. */
  pendingPlanId?: string | null;
  /** The provider's stored decline reason, verbatim, for support. */
  failureReason: string | null;
  /** The same reason as a sentence the page can render. */
  failureMessage: string | null;
  /** How many attempts have failed so far. */
  attemptCount: number;
  /** The size of the retry ladder, including the first attempt. */
  maxAttempts: number;
  /** The next scheduled attempt, while past due. */
  nextRetryAt: string | null;
  /** When access ends (active period end, or the dunning window end). */
  accessEndsAt: string | null;
  payments: BillingPaymentSummary[];
  refunds: BillingRefundSummary[];
};

function planView(row: SubscriptionRow): BillingPlanView | null {
  const plan = getPlan(row.planId);

  if (!plan) return null;

  return {
    id: plan.id,
    name: plan.name,
    amountMinor: row.amountMinor,
    currency: row.currency,
    interval: row.interval,
    intervalMonths: row.intervalMonths,
    priceLabel: formatRub(row.amountMinor),
    intervalLabel: formatInterval({
      ...plan,
      intervalMonths: row.intervalMonths,
    }),
  };
}

export async function getBillingState(
  userId: string,
  now: Date = new Date(),
): Promise<BillingPageState> {
  // Settlement is a writer the row below must see, so it stays first. The row
  // read and the history reads are independent of each other and share one
  // round trip.
  await settleSubscriptions(now);

  const [row, [paymentRows, refundRows]] = await Promise.all([
    getSubscriptionForUser(userId),
    Promise.all([
      db
        .select()
        .from(payment)
        .where(eq(payment.userId, userId))
        .orderBy(desc(payment.createdAt))
        .limit(20),
      db
        .select()
        .from(refund)
        .where(eq(refund.userId, userId))
        .orderBy(desc(refund.createdAt))
        .limit(20),
    ]),
  ]);

  const config = billingConfig();

  if (!row) {
    return {
      plan: null,
      phase: "free",
      status: "free",
      hasSavedPaymentMethod: false,
      amountMinor: null,
      currency: "RUB",
      nextChargeAt: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      card: null,
      isTest: false,
      hasProAccess: false,
      pendingPlanId: null,
      failureReason: null,
      failureMessage: null,
      attemptCount: 0,
      maxAttempts: config.retryDelaysHours.length + 1,
      nextRetryAt: null,
      accessEndsAt: null,
      payments: [],
      refunds: [],
    };
  }

  const phase = subscriptionPhase(row, {
    now,
    dunningDays: config.dunningDays,
  });
  const entitlement = entitlementPhase(row, now, {
    allowTestPayments: config.allowTestPayments,
    dunningDays: config.dunningDays,
    graceMs: config.entitlementGraceMinutes * 60_000,
  });
  const entitlements = entitlementsForAccess(row.planId, entitlement);

  logEntitlementDecision(phase.name, entitlement);

  return {
    plan: planView(row),
    phase: phase.name,
    status: row.status,
    hasSavedPaymentMethod: phase.hasSavedPaymentMethod,
    amountMinor: row.amountMinor,
    currency: row.currency,
    nextChargeAt:
      phase.name === "active" && row.currentPeriodEnd
        ? row.currentPeriodEnd.toISOString()
        : phase.name.startsWith("past_due") && phase.nextRetryAt
          ? phase.nextRetryAt.toISOString()
          : null,
    currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: phase.cancelAtPeriodEnd,
    card:
      row.cardLast4 || row.cardBrand || phase.hasSavedPaymentMethod
        ? {
            last4: row.cardLast4,
            brand: row.cardBrand,
            expiryMonth: row.cardExpiryMonth,
            expiryYear: row.cardExpiryYear,
          }
        : null,
    isTest: phase.isTest,
    hasProAccess: entitlements.tier !== "free",
    pendingPlanId: row.pendingPlanId ?? null,
    failureReason: phase.failureReason,
    failureMessage: describeDecline(phase.failureReason),
    attemptCount: row.retryCount,
    maxAttempts: config.retryDelaysHours.length + 1,
    nextRetryAt: phase.nextRetryAt?.toISOString() ?? null,
    accessEndsAt: phase.accessEndsAt?.toISOString() ?? null,
    payments: paymentRows.map((entry) => {
      const attempt = paymentAttemptState(entry);

      return {
        id: entry.id,
        kind: entry.kind,
        status: entry.status,
        phase: attempt.phase,
        failureReason: attempt.failureReason,
        failureCode: attempt.failureCode,
        amountMinor: entry.amountMinor,
        currency: entry.currency,
        isTest: entry.isTest,
        createdAt: entry.createdAt.toISOString(),
      };
    }),
    refunds: refundRows.map((entry) => ({
      id: entry.id,
      paymentId: entry.paymentId,
      status: entry.status,
      phase: refundPhase(entry).phase,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      createdAt: entry.createdAt.toISOString(),
    })),
  };
}
