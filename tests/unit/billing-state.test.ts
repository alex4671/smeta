import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  PAYMENT_FAILURE_CODES,
  PAYMENT_ATTEMPT_PHASES,
  SUBSCRIPTION_PHASE_NAMES,
  paymentAttemptPhase,
  paymentAttemptState,
  paymentFailureCode,
  subscriptionPhase,
  type PaymentAttemptRow,
  type SubscriptionPhaseRow,
} from "../../app/lib/billing/subscription.server";
import { fixedClock, testBillingConfig } from "../helpers/fixed-clock";

const clock = fixedClock();
const config = testBillingConfig();

function subscription(
  overrides: Partial<SubscriptionPhaseRow> = {},
): SubscriptionPhaseRow {
  return {
    status: "active",
    cancelAtPeriodEnd: false,
    paymentMethodId: "method-1",
    currentPeriodEnd: clock.plusDays(10),
    nextRetryAt: null,
    isTest: false,
    lastFailureReason: null,
    ...overrides,
  };
}

function attempt(
  overrides: Partial<PaymentAttemptRow> = {},
): PaymentAttemptRow {
  return {
    status: "pending",
    providerPaymentId: null,
    confirmationUrl: null,
    failureReason: null,
    ...overrides,
  };
}

describe("subscription phase", () => {
  const cases: Array<{
    name: string;
    row: SubscriptionPhaseRow;
    phase: string;
    hasSavedPaymentMethod?: boolean;
  }> = [
    {
      name: "incomplete before any payment",
      row: subscription({
        status: "incomplete",
        paymentMethodId: null,
        currentPeriodEnd: null,
      }),
      phase: "incomplete",
      hasSavedPaymentMethod: false,
    },
    {
      name: "active with a running period",
      row: subscription(),
      phase: "active",
    },
    {
      name: "active cancelling at the period end",
      row: subscription({ cancelAtPeriodEnd: true }),
      phase: "active_cancelling",
    },
    {
      name: "active cancelling without a saved method",
      row: subscription({ cancelAtPeriodEnd: true, paymentMethodId: null }),
      phase: "active_cancelling",
      hasSavedPaymentMethod: false,
    },
    {
      name: "active whose cancelling period has ended",
      row: subscription({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: clock.plusDays(-1),
      }),
      phase: "canceled",
    },
    {
      name: "active whose renewal period has ended",
      row: subscription({ currentPeriodEnd: clock.plusDays(-1) }),
      phase: "active",
    },
    {
      name: "past due with retries and a saved method",
      row: subscription({
        status: "past_due",
        currentPeriodEnd: clock.plusDays(-2),
        nextRetryAt: clock.plusDays(1),
      }),
      phase: "past_due",
    },
    {
      name: "past due cancelling at the period end",
      row: subscription({
        status: "past_due",
        cancelAtPeriodEnd: true,
        currentPeriodEnd: clock.plusDays(-2),
      }),
      phase: "past_due_cancelling",
    },
    {
      name: "past due with no saved payment method",
      row: subscription({
        status: "past_due",
        paymentMethodId: null,
        currentPeriodEnd: clock.plusDays(-2),
      }),
      phase: "past_due_no_payment_method",
      hasSavedPaymentMethod: false,
    },
    {
      name: "past due cancelling with no saved method keeps the actionable phase",
      row: subscription({
        status: "past_due",
        cancelAtPeriodEnd: true,
        paymentMethodId: null,
        currentPeriodEnd: clock.plusDays(-2),
      }),
      phase: "past_due_no_payment_method",
      hasSavedPaymentMethod: false,
    },
    {
      name: "past due whose dunning window has ended",
      row: subscription({
        status: "past_due",
        currentPeriodEnd: clock.plusDays(-8),
      }),
      phase: "suspended",
    },
    {
      name: "suspended",
      row: subscription({ status: "suspended" }),
      phase: "suspended",
    },
    {
      name: "rebind required",
      row: subscription({ status: "rebind_required", paymentMethodId: null }),
      phase: "rebind_required",
      hasSavedPaymentMethod: false,
    },
    {
      name: "canceled even while a stored period looks future",
      row: subscription({ status: "canceled" }),
      phase: "canceled",
    },
  ];

  for (const entry of cases) {
    it("names " + entry.name, () => {
      const phase = subscriptionPhase(entry.row, {
        now: clock.now,
        dunningDays: config.dunningDays,
      });

      expect(phase.name).toBe(entry.phase);
      expect(phase.hasSavedPaymentMethod).toBe(
        entry.hasSavedPaymentMethod ?? Boolean(entry.row.paymentMethodId),
      );
    });
  }

  it("carries the access end, retry time, test flag and failure facts", () => {
    const periodEnd = clock.plusDays(-2);
    const nextRetryAt = clock.plusDays(1);
    const phase = subscriptionPhase(
      subscription({
        status: "past_due",
        currentPeriodEnd: periodEnd,
        nextRetryAt,
        isTest: true,
        lastFailureReason: "insufficient_funds",
      }),
      { now: clock.now, dunningDays: config.dunningDays },
    );

    expect(phase.accessEndsAt?.toISOString()).toBe(
      clock.plusDays(5).toISOString(),
    );
    expect(phase.nextRetryAt?.toISOString()).toBe(nextRetryAt.toISOString());
    expect(phase.isTest).toBe(true);
    expect(phase.failureReason).toBe("insufficient_funds");
    expect(phase.failureCode).toBe("insufficient_funds");
  });

  it("keeps a cancelling phase's saved-method fact explicit", () => {
    const withCard = subscriptionPhase(
      subscription({ cancelAtPeriodEnd: true }),
      { now: clock.now, dunningDays: config.dunningDays },
    );
    const withoutCard = subscriptionPhase(
      subscription({ cancelAtPeriodEnd: true, paymentMethodId: null }),
      { now: clock.now, dunningDays: config.dunningDays },
    );

    expect(withCard.name).toBe("active_cancelling");
    expect(withCard.hasSavedPaymentMethod).toBe(true);
    expect(withoutCard.name).toBe("active_cancelling");
    expect(withoutCard.hasSavedPaymentMethod).toBe(false);
  });

  it("always returns a member of the phase union", () => {
    const statuses = [
      "incomplete",
      "active",
      "past_due",
      "suspended",
      "rebind_required",
      "canceled",
    ] as const;

    fc.assert(
      fc.property(
        fc.constantFrom(...statuses),
        fc.boolean(),
        fc.option(fc.constant("method-1"), { nil: null }),
        fc.option(
          fc.integer({
            min: clock.plusDays(-30).getTime(),
            max: clock.plusDays(30).getTime(),
          }),
          { nil: null },
        ),
        fc.option(
          fc.integer({
            min: clock.plusDays(-30).getTime(),
            max: clock.plusDays(30).getTime(),
          }),
          { nil: null },
        ),
        fc.boolean(),
        fc.option(fc.string(), { nil: null }),
        (
          status,
          cancelAtPeriodEnd,
          paymentMethodId,
          endMs,
          retryMs,
          isTest,
          reason,
        ) => {
          const phase = subscriptionPhase(
            {
              status,
              cancelAtPeriodEnd,
              paymentMethodId,
              currentPeriodEnd: endMs === null ? null : new Date(endMs),
              nextRetryAt: retryMs === null ? null : new Date(retryMs),
              isTest,
              lastFailureReason: reason,
            },
            { now: clock.now, dunningDays: config.dunningDays },
          );

          expect(SUBSCRIPTION_PHASE_NAMES).toContain(phase.name);
        },
      ),
    );
  });
});

describe("payment attempt phase", () => {
  const cases: Array<[string, PaymentAttemptRow, string, boolean]> = [
    ["not sent to the provider", attempt(), "created", false],
    [
      "sent with a provider identifier but no confirmation page",
      attempt({ providerPaymentId: "provider-1" }),
      "submitted",
      false,
    ],
    [
      "waiting on the provider page",
      attempt({
        providerPaymentId: "provider-1",
        confirmationUrl: "https://pay.test/1",
      }),
      "awaiting_provider",
      false,
    ],
    [
      "settled successfully",
      attempt({ status: "succeeded" }),
      "succeeded",
      true,
    ],
    ["canceled", attempt({ status: "canceled" }), "canceled", true],
    ["failed", attempt({ status: "failed" }), "failed", true],
    [
      "a failed row without a provider identifier stays terminal",
      attempt({ status: "failed", failureReason: "consent_not_recorded" }),
      "failed",
      true,
    ],
  ];

  for (const [name, row, phase, terminal] of cases) {
    it("names " + name, () => {
      const state = paymentAttemptState(row);

      expect(state.phase).toBe(phase);
      expect(state.isTerminal).toBe(terminal);
    });
  }

  it("exposes the failure code and the raw stored string", () => {
    const state = paymentAttemptState(
      attempt({
        status: "failed",
        failureReason: "card_expired",
      }),
    );

    expect(state.phase).toBe("failed");
    expect(state.failureCode).toBe("card_expired");
    expect(state.failureReason).toBe("card_expired");
  });

  it("never gives a terminal payment a non-terminal phase", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("succeeded", "canceled", "failed"),
        fc.option(fc.string(), { nil: null }),
        fc.option(fc.string(), { nil: null }),
        (status, providerPaymentId, confirmationUrl) => {
          const state = paymentAttemptState({
            status,
            providerPaymentId,
            confirmationUrl,
            failureReason: null,
          });

          expect(state.isTerminal).toBe(true);
          expect(["succeeded", "canceled", "failed"]).toContain(state.phase);
        },
      ),
    );
  });

  it("always returns a member of the phase union", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("pending", "succeeded", "canceled", "failed"),
        fc.option(fc.string(), { nil: null }),
        fc.option(fc.string(), { nil: null }),
        (status, providerPaymentId, confirmationUrl) => {
          expect(PAYMENT_ATTEMPT_PHASES).toContain(
            paymentAttemptPhase({
              status,
              providerPaymentId,
              confirmationUrl,
              failureReason: null,
            }),
          );
        },
      ),
    );
  });
});

describe("payment failure codes", () => {
  const cases: Array<[string, string]> = [
    ["amount_mismatch", "amount_mismatch"],
    ["provider_mismatch", "provider_mismatch"],
    ["provider_abandoned", "provider_abandoned"],
    ["not_paid", "not_paid"],
    ["superseded", "superseded"],
    ["consent_not_recorded", "consent_not_recorded"],
    ["missing_confirmation_url", "missing_confirmation_url"],
    ["missing_subscription", "missing_subscription"],
    ["not_activatable", "not_activatable"],
    ["canceled", "canceled"],
    ["payment_canceled", "canceled"],
    ["insufficient_funds", "insufficient_funds"],
    ["issuer_unavailable", "issuer_unavailable"],
    ["call_issuer", "call_issuer"],
    ["card_expired", "card_expired"],
    ["expired_card", "card_expired"],
    ["permission_revoked", "permission_revoked"],
    ["revoked_permission", "permission_revoked"],
    ["payment_method_restricted", "payment_method_restricted"],
    ["restricted_method", "payment_method_restricted"],
    ["method_restricted", "payment_method_restricted"],
    ["fraud_suspected", "fraud_suspected"],
    ["invalid_card", "invalid_card"],
    ["card_invalid", "invalid_card"],
    ["unsupported_card", "unsupported_card"],
    ["card_not_supported", "unsupported_card"],
    ["country_not_supported", "country_not_supported"],
    ["unsupported_country", "country_not_supported"],
    ["merchant_canceled", "merchant_canceled"],
    ["merchant_cancelled", "merchant_canceled"],
    ["canceled_by_merchant", "merchant_canceled"],
    ["cancelled_by_merchant", "merchant_canceled"],
    ["timeout", "timeout"],
    ["gateway_timeout", "timeout"],
    ["network", "network"],
    ["network_error", "network"],
    ["gateway_network", "network"],
    ["provider_unavailable", "provider_unavailable"],
    ["service_unavailable", "provider_unavailable"],
    ["3d_secure_failed", "three_d_secure_failed"],
    ["3ds_failed", "three_d_secure_failed"],
    ["three_d_secure_failed", "three_d_secure_failed"],
    ["gateway:timeout", "timeout"],
    ["gateway:network", "network"],
    ["gateway:rejected", "gateway_rejected"],
    ["gateway:server", "gateway_server"],
    ["gateway:not_configured", "gateway_not_configured"],
    ["gateway:forbidden", "gateway_forbidden"],
    ["gateway:invalid_response", "gateway_invalid_response"],
    ["gateway:mystery", "gateway_other"],
    ["receipt:missing_payer_email", "receipt_missing_payer_email"],
    ["receipt:missing_tax_config", "receipt_missing_tax_config"],
    ["receipt:mystery", "receipt_blocked"],
    ["mystery_decline", "unknown"],
  ];

  for (const [reason, code] of cases) {
    it("maps " + reason + " to " + code, () => {
      expect(paymentFailureCode(reason)).toBe(code);
    });
  }

  it("returns null when there is no failure reason", () => {
    expect(paymentFailureCode(null)).toBeNull();
    expect(paymentFailureCode(undefined)).toBeNull();
    expect(paymentFailureCode("")).toBeNull();
  });

  it("keeps an unknown reason readable", () => {
    const reason = "some_new_provider_reason";
    const state = paymentAttemptState(
      attempt({ status: "failed", failureReason: reason }),
    );

    expect(paymentFailureCode(reason)).toBe("unknown");
    expect(state.failureCode).toBe("unknown");
    expect(state.failureReason).toBe(reason);
  });

  it("only ever returns a known code for a non-blank reason", () => {
    fc.assert(
      fc.property(fc.string(), (reason) => {
        fc.pre(reason.trim() !== "");

        expect(PAYMENT_FAILURE_CODES).toContain(paymentFailureCode(reason));
      }),
    );
  });

  it("keeps any unrecognised reason readable", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (reason) => {
        fc.pre(paymentFailureCode(reason) === "unknown");

        const state = paymentAttemptState({
          status: "failed",
          providerPaymentId: null,
          confirmationUrl: null,
          failureReason: reason,
        });

        expect(state.failureCode).toBe("unknown");
        expect(state.failureReason).toBe(reason);
      }),
    );
  });
});
