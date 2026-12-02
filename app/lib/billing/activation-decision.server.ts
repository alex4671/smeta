import type {
  PaymentKind,
  PaymentStatus,
  ReceiptState,
  SubscriptionStatus,
} from "../db/billing-schema";
import {
  isAbandonedCheckoutPayment,
  type ProviderPayment,
} from "./gateway.server";
import { addMonthsClamped, parseAmountMinor, type Plan } from "./plans.server";

/**
 * The pure activation policy.
 *
 * `applyProviderPayment` is the persistence adapter: it fetches the rows,
 * calls this function, performs the writes the decision names, and keeps the
 * conditional-update guards that make a race safe. Nothing here touches the
 * database, the clock or the provider.
 *
 * | decision | meaning |
 * | --- | --- |
 * | activate | write the paid period and settle the attempt |
 * | active | the subscription is already active; do not extend it again |
 * | pending | the provider page is still open |
 * | card_not_saved | money moved, but there is no method to charge again |
 * | test_payment | a test charge moved no real money |
 * | stale | settled for a period already passed or a stopped subscription |
 * | failed | the provider object does not describe a usable payment |
 */

/** A subscription that was stopped, by the payer or by the policy. */
const STOPPED_STATUSES: SubscriptionStatus[] = [
  "canceled",
  "suspended",
  "rebind_required",
];

export type ActivationPaymentFacts = {
  kind: PaymentKind;
  status: PaymentStatus;
  providerPaymentId: string | null;
  periodIndex: number;
  amountMinor: number;
  currency: string;
  failureReason: string | null;
  receiptState: ReceiptState;
};

export type ActivationSubscriptionFacts = {
  id: string;
  status: SubscriptionStatus;
  cancelAtPeriodEnd: boolean;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  periodIndex: number;
  intervalMonths: number;
  paymentMethodId: string | null;
};

export type ActivationConfig = {
  allowTestPayments: boolean;
  fiscalMode: "none" | "provider";
};

export type ActivationFailureReason =
  | "provider_mismatch"
  | "amount_mismatch"
  | "canceled"
  | "provider_abandoned"
  | "not_paid"
  | "missing_subscription"
  | "not_activatable"
  | "previously_failed";

export type ActivationStaleReason =
  | "period_advanced"
  | "subscription_stopped"
  | "duplicate_initial";

export type ActivationDecision =
  | {
      status: "activate";
      subscriptionId: string;
      periodStart: Date;
      periodEnd: Date;
      periodIndex: number;
      methodSaved: boolean;
    }
  | {
      status: "active";
      subscriptionId: string;
      nextChargeAt: Date | null;
    }
  | { status: "pending"; confirmationUrl: string | null }
  | { status: "card_not_saved" }
  | { status: "test_payment" }
  | {
      status: "stale";
      reason: ActivationStaleReason;
      /** Whether the payment row still needs its terminal write. */
      settle: boolean;
    }
  | {
      status: "failed";
      reason: ActivationFailureReason;
      /** The stored reason to keep outward for a previously failed row. */
      storedReason: string | null;
      /** A late provider result on a failed row may still be recorded. */
      storeProviderOutcome: boolean;
    };

function failed(
  reason: ActivationFailureReason,
  extra: { storedReason?: string | null; storeProviderOutcome?: boolean } = {},
): ActivationDecision {
  return {
    status: "failed",
    reason,
    storedReason: extra.storedReason ?? null,
    storeProviderOutcome: extra.storeProviderOutcome ?? false,
  };
}

export function decideActivation({
  payment,
  subscription,
  provider,
  config,
  plan = null,
  now,
}: {
  payment: ActivationPaymentFacts;
  subscription: ActivationSubscriptionFacts | null;
  provider: ProviderPayment;
  config: ActivationConfig;
  /** The plan this payment bought, resolved from its frozen amount. */
  plan?: Plan | null;
  now: Date;
}): ActivationDecision {
  // A failed row is closed for good. A late provider result is evidence, not
  // a reason to reopen it.
  if (payment.status === "failed") {
    return failed("previously_failed", {
      storedReason: payment.failureReason,
      storeProviderOutcome:
        provider.status === "succeeded" || provider.status === "canceled",
    });
  }

  if (payment.providerPaymentId && payment.providerPaymentId !== provider.id) {
    return failed("provider_mismatch");
  }

  const providerAmountMinor = parseAmountMinor(provider.amount.value);
  const currencyMatches =
    provider.amount.currency.toUpperCase() === payment.currency.toUpperCase();

  if (
    providerAmountMinor === null ||
    providerAmountMinor !== payment.amountMinor ||
    !currencyMatches
  ) {
    return failed("amount_mismatch");
  }

  if (provider.status === "canceled") {
    return failed("canceled");
  }

  if (provider.status !== "succeeded") {
    if (payment.kind === "initial" && isAbandonedCheckoutPayment(provider)) {
      return failed("provider_abandoned");
    }

    return {
      status: "pending",
      confirmationUrl: provider.confirmationUrl,
    };
  }

  if (!provider.paid) {
    return failed("not_paid");
  }

  if (provider.test && !config.allowTestPayments) {
    return { status: "test_payment" };
  }

  const method = provider.paymentMethod;
  const methodSaved =
    method?.saved === true &&
    typeof method.id === "string" &&
    method.id.length > 0;

  if (payment.kind === "initial" && !methodSaved) {
    return { status: "card_not_saved" };
  }

  if (!subscription) {
    return failed("missing_subscription");
  }

  // Already applied: a reload must not extend the period twice. An initial
  // payment that settled without activating (card not saved, or test mode) is
  // allowed through only while the subscription is still incomplete.
  if (payment.status === "succeeded") {
    if (subscription.status === "active") {
      return {
        status: "active",
        subscriptionId: subscription.id,
        nextChargeAt: subscription.currentPeriodEnd,
      };
    }

    if (payment.kind === "renewal") {
      return {
        status: "stale",
        reason: STOPPED_STATUSES.includes(subscription.status)
          ? "subscription_stopped"
          : "period_advanced",
        settle: false,
      };
    }

    if (payment.kind === "initial" && subscription.status !== "incomplete") {
      return {
        status: "stale",
        reason: "period_advanced",
        settle: false,
      };
    }
  }

  if (payment.kind === "initial" && subscription.status === "active") {
    return {
      status: "active",
      subscriptionId: subscription.id,
      nextChargeAt: subscription.currentPeriodEnd,
    };
  }

  // A charge that settles after the payer stopped must not undo the stop.
  if (
    payment.kind === "renewal" &&
    STOPPED_STATUSES.includes(subscription.status)
  ) {
    return {
      status: "stale",
      reason: "subscription_stopped",
      settle: true,
    };
  }

  // A renewal advances exactly the period it paid for.
  if (
    payment.kind === "renewal" &&
    payment.periodIndex !== subscription.periodIndex + 1
  ) {
    return {
      status: "stale",
      reason: "period_advanced",
      settle: true,
    };
  }

  const periodStart =
    payment.kind === "renewal" ? (subscription.currentPeriodEnd ?? now) : now;
  const intervalMonths =
    plan?.intervalMonths ?? (subscription.intervalMonths || 1);
  const periodEnd = addMonthsClamped(periodStart, intervalMonths);
  // A renewal advances the row; an initial payment keeps the monotonic index
  // the checkout reserved for this subscription life.
  const periodIndex =
    payment.kind === "renewal"
      ? subscription.periodIndex + 1
      : subscription.periodIndex;

  return {
    status: "activate",
    subscriptionId: subscription.id,
    periodStart,
    periodEnd,
    periodIndex,
    methodSaved,
  };
}
