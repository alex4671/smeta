import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  decideActivation,
  type ActivationDecision,
  type ActivationPaymentFacts,
  type ActivationSubscriptionFacts,
} from "../../app/lib/billing/activation-decision.server";
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";
import { addMonthsClamped } from "../../app/lib/billing/plans.server";
import { fixedClock, testBillingConfig } from "../helpers/fixed-clock";

const clock = fixedClock();

function payment(
  overrides: Partial<ActivationPaymentFacts> = {},
): ActivationPaymentFacts {
  return {
    kind: "initial",
    status: "pending",
    providerPaymentId: "provider-1",
    periodIndex: 0,
    amountMinor: 49_000,
    currency: "RUB",
    failureReason: null,
    receiptState: "none",
    ...overrides,
  };
}

function subscription(
  overrides: Partial<ActivationSubscriptionFacts> = {},
): ActivationSubscriptionFacts {
  return {
    id: "subscription-1",
    status: "incomplete",
    cancelAtPeriodEnd: false,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    periodIndex: 0,
    intervalMonths: 1,
    paymentMethodId: null,
    ...overrides,
  };
}

function provider(overrides: Partial<ProviderPayment> = {}): ProviderPayment {
  return {
    id: "provider-1",
    status: "succeeded",
    paid: true,
    test: false,
    amount: { value: "490.00", currency: "RUB" },
    confirmationUrl: null,
    paymentMethod: {
      id: "method-1",
      saved: true,
      card: {
        last4: "4242",
        brand: "Visa",
        expiryMonth: 12,
        expiryYear: 2030,
      },
    },
    cancellation: null,
    createdAt: null,
    ...overrides,
  };
}

function decide(
  input: {
    payment?: Partial<ActivationPaymentFacts>;
    subscription?: ActivationSubscriptionFacts | null;
    provider?: Partial<ProviderPayment>;
    allowTestPayments?: boolean;
  } = {},
): ActivationDecision {
  return decideActivation({
    payment: payment(input.payment),
    subscription:
      input.subscription === undefined ? subscription() : input.subscription,
    provider: provider(input.provider),
    config: testBillingConfig({
      allowTestPayments: input.allowTestPayments ?? false,
    }),
    now: clock.now,
  });
}

describe("activation decision", () => {
  it("activates an initial payment that saved a method", () => {
    const decision = decide();

    expect(decision).toMatchObject({
      status: "activate",
      subscriptionId: "subscription-1",
      periodIndex: 0,
      methodSaved: true,
    });

    if (decision.status !== "activate") throw new Error("expected activate");

    expect(decision.periodStart.toISOString()).toBe(clock.now.toISOString());
    expect(decision.periodEnd.toISOString()).toBe(
      addMonthsClamped(clock.now, 1).toISOString(),
    );
  });

  it("activates a renewal for exactly the next period", () => {
    const periodEnd = clock.plusDays(5);
    const decision = decide({
      payment: { kind: "renewal", periodIndex: 1 },
      subscription: subscription({
        status: "active",
        currentPeriodStart: clock.plusDays(-25),
        currentPeriodEnd: periodEnd,
        periodIndex: 0,
        paymentMethodId: "method-1",
      }),
    });

    expect(decision).toMatchObject({
      status: "activate",
      periodIndex: 1,
      methodSaved: true,
    });

    if (decision.status !== "activate") throw new Error("expected activate");

    expect(decision.periodStart.toISOString()).toBe(periodEnd.toISOString());
    expect(decision.periodEnd.toISOString()).toBe(
      addMonthsClamped(periodEnd, 1).toISOString(),
    );
  });

  it("keeps a provider page that is still open pending", () => {
    expect(
      decide({
        provider: {
          status: "pending",
          paid: false,
          confirmationUrl: "https://pay.test/3ds",
          paymentMethod: {
            id: "method-3ds",
            saved: false,
            status: "inactive",
            card: null,
          },
          authorizationAttempted: true,
          threeDSecureChallengePending: true,
        },
      }),
    ).toEqual({
      status: "pending",
      confirmationUrl: "https://pay.test/3ds",
    });
  });

  it("refuses to activate when the method was not saved", () => {
    expect(
      decide({
        provider: {
          paymentMethod: { id: null, saved: false, card: null },
        },
      }),
    ).toEqual({ status: "card_not_saved" });
  });

  it("records a test payment without activating it", () => {
    expect(decide({ provider: { test: true } })).toEqual({
      status: "test_payment",
    });
  });

  it("activates a test payment when the operator opted in", () => {
    expect(
      decide({ provider: { test: true }, allowTestPayments: true }),
    ).toMatchObject({ status: "activate", methodSaved: true });
  });

  it("does not revive a stopped subscription from a late renewal", () => {
    expect(
      decide({
        payment: { kind: "renewal", periodIndex: 1 },
        subscription: subscription({
          status: "canceled",
          paymentMethodId: "method-1",
        }),
      }),
    ).toEqual({
      status: "stale",
      reason: "subscription_stopped",
      settle: true,
    });
  });

  it("does not extend a period the subscription already passed", () => {
    expect(
      decide({
        payment: { kind: "renewal", periodIndex: 1 },
        subscription: subscription({
          status: "active",
          periodIndex: 2,
          paymentMethodId: "method-1",
        }),
      }),
    ).toEqual({
      status: "stale",
      reason: "period_advanced",
      settle: true,
    });
  });

  it("reports an already-settled late renewal without settling it again", () => {
    expect(
      decide({
        payment: { kind: "renewal", status: "succeeded", periodIndex: 1 },
        subscription: subscription({
          status: "past_due",
          periodIndex: 1,
          paymentMethodId: "method-1",
        }),
      }),
    ).toEqual({
      status: "stale",
      reason: "period_advanced",
      settle: false,
    });
  });

  it("reports an already-active subscription without writing another period", () => {
    const periodEnd = clock.plusDays(10);
    const decision = decide({
      payment: { kind: "initial", status: "succeeded" },
      subscription: subscription({
        status: "active",
        currentPeriodEnd: periodEnd,
        paymentMethodId: "method-1",
      }),
    });

    expect(decision).toEqual({
      status: "active",
      subscriptionId: "subscription-1",
      nextChargeAt: periodEnd,
    });
  });

  it("treats an initial payment for an already-active row as active", () => {
    expect(
      decide({
        subscription: subscription({
          status: "active",
          currentPeriodEnd: clock.plusDays(10),
          paymentMethodId: "method-1",
        }),
      }),
    ).toMatchObject({ status: "active" });
  });

  const failures: Array<
    [string, Partial<ActivationPaymentFacts>, Partial<ProviderPayment>, string]
  > = [
    [
      "a provider identifier mismatch",
      {},
      { id: "provider-other" },
      "provider_mismatch",
    ],
    [
      "an amount mismatch",
      {},
      { amount: { value: "1.00", currency: "RUB" } },
      "amount_mismatch",
    ],
    [
      "a canceled payment",
      {},
      {
        status: "canceled",
        paid: false,
        cancellation: { party: "yoo_money", reason: "payment_canceled" },
      },
      "canceled",
    ],
    [
      "an abandoned initial checkout",
      {},
      {
        status: "pending",
        paid: false,
        confirmationUrl: "https://pay.test/declined",
        paymentMethod: {
          id: "method-declined",
          saved: false,
          status: "inactive",
          card: null,
        },
        authorizationAttempted: true,
      },
      "provider_abandoned",
    ],
    [
      "a charge the provider did not mark paid",
      {},
      { paid: false },
      "not_paid",
    ],
  ];

  for (const [name, paymentFacts, providerFacts, reason] of failures) {
    it("rejects " + name, () => {
      expect(
        decide({
          payment: paymentFacts,
          provider: providerFacts,
        }),
      ).toEqual({
        status: "failed",
        reason,
        storedReason: null,
        storeProviderOutcome: false,
      });
    });
  }

  it("reports a previously failed payment without reopening it", () => {
    expect(
      decide({
        payment: { status: "failed", failureReason: "consent_not_recorded" },
        provider: { status: "pending", paid: false },
      }),
    ).toEqual({
      status: "failed",
      reason: "previously_failed",
      storedReason: "consent_not_recorded",
      storeProviderOutcome: false,
    });
  });

  it("stores a provider outcome that arrived for a failed row", () => {
    expect(
      decide({
        payment: { status: "failed", failureReason: "consent_not_recorded" },
        provider: { status: "canceled", paid: false },
      }),
    ).toMatchObject({
      status: "failed",
      reason: "previously_failed",
      storedReason: "consent_not_recorded",
      storeProviderOutcome: true,
    });
  });

  it("reports a missing subscription as a named failure", () => {
    expect(decide({ subscription: null })).toEqual({
      status: "failed",
      reason: "missing_subscription",
      storedReason: null,
      storeProviderOutcome: false,
    });
  });

  it("never gives a rejected decision a next state or an empty reason", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), (amountMinor) => {
        fc.pre(amountMinor !== 49_000);

        const decision = decide({
          provider: {
            amount: {
              value: (amountMinor / 100).toFixed(2),
              currency: "RUB",
            },
          },
        });

        expect(decision).toMatchObject({
          status: "failed",
          reason: "amount_mismatch",
        });
        expect(decision).not.toHaveProperty("next");
      }),
    );
  });

  it("never returns an unnamed decision", () => {
    if (decide().status === "failed") {
      throw new Error("expected an applied decision");
    }

    // The failed and stale decisions carry named reasons; neither carries a
    // next state. This is the shared rejected-transition invariant.
    const failed = decide({
      provider: { amount: { value: "1.00", currency: "RUB" } },
    });

    expect(failed).toMatchObject({
      status: "failed",
      reason: expect.any(String),
    });
    expect(failed).not.toHaveProperty("next");

    const stale = decide({
      payment: { kind: "renewal", periodIndex: 1 },
      subscription: subscription({
        status: "canceled",
        paymentMethodId: "method-1",
      }),
    });

    expect(stale).toMatchObject({
      status: "stale",
      reason: "subscription_stopped",
    });
    expect(stale).not.toHaveProperty("next");
  });
});
