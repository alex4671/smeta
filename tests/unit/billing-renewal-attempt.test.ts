import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  RENEWAL_CLAIM_LEASE_MS,
  decideRenewalAttempt,
  renewalAttemptPhase,
  renewalClaimPhase,
  renewalIdempotencyKey,
  type RenewalAttemptConfig,
  type RenewalAttemptDecision,
  type RenewalAttemptPhase,
} from "../../app/lib/billing/renewal-attempt.server";
import type {
  PaymentRow,
  SubscriptionRow,
} from "../../app/lib/billing/subscription.server";
import { fixedClock } from "../helpers/fixed-clock";

const clock = fixedClock();

function subscriptionRow(
  overrides: Partial<SubscriptionRow> = {},
): SubscriptionRow {
  return {
    id: "subscription-1",
    userId: "user-1",
    planId: "pro-monthly",
    status: "active",
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: clock.plusDays(-31),
    currentPeriodEnd: clock.plusDays(-1),
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    consentId: null,
    retryCount: 0,
    nextRetryAt: null,
    lastFailureReason: null,
    renewalClaimedAt: null,
    isTest: false,
    canceledAt: null,
    createdAt: clock.plusDays(-60),
    updatedAt: clock.plusDays(-1),
    ...overrides,
  };
}

function paymentRow(overrides: Partial<PaymentRow> = {}): PaymentRow {
  return {
    id: "attempt-1",
    userId: "user-1",
    subscriptionId: "subscription-1",
    kind: "renewal",
    periodIndex: 1,
    attempt: 1,
    providerPaymentId: null,
    idempotencyKey: "renewal:subscription-1:1",
    status: "pending",
    amountMinor: 49_000,
    currency: "RUB",
    confirmationUrl: null,
    isTest: false,
    cancellationParty: null,
    cancellationReason: null,
    failureReason: null,
    receiptState: "none",
    createdAt: clock.plusDays(-1),
    updatedAt: clock.plusDays(-1),
    settledAt: null,
    ...overrides,
  };
}

function config(
  overrides: Partial<RenewalAttemptConfig> = {},
): RenewalAttemptConfig {
  return {
    now: clock.now,
    configured: true,
    allowTestPayments: false,
    ...overrides,
  };
}

function phaseOf(
  subscription: SubscriptionRow,
  latest: PaymentRow | undefined,
): RenewalAttemptPhase {
  return renewalAttemptPhase(
    subscription,
    subscription.periodIndex + 1,
    latest,
  );
}

function phaseShape(phase: RenewalAttemptPhase) {
  return phase.kind === "none"
    ? { kind: "none", attemptId: null }
    : { kind: phase.kind, attemptId: phase.attempt.id };
}

function decisionOf(
  subscription: SubscriptionRow,
  latest: PaymentRow | undefined,
  overrides: Partial<RenewalAttemptConfig> = {},
): RenewalAttemptDecision {
  return decideRenewalAttempt(
    phaseOf(subscription, latest),
    subscription,
    config(overrides),
  );
}

function decisionShape(decision: RenewalAttemptDecision) {
  switch (decision.kind) {
    case "create": {
      return {
        kind: "create",
        attempt: decision.attempt,
        idempotencyKey: decision.idempotencyKey,
      };
    }

    case "reuse": {
      return { kind: "reuse", paymentId: decision.payment.id };
    }

    case "skip": {
      return { kind: "skip", reason: decision.reason };
    }
  }
}

describe("renewal attempt phase", () => {
  const cases: Array<{
    name: string;
    subscription?: Partial<SubscriptionRow>;
    latest?: PaymentRow;
    expected: RenewalAttemptPhase["kind"];
  }> = [
    {
      name: "no attempt yet",
      expected: "none",
    },
    {
      name: "a pending attempt with no provider identifier",
      latest: paymentRow({ status: "pending", providerPaymentId: null }),
      expected: "unresolved_timeout",
    },
    {
      name: "a pending attempt the provider holds",
      latest: paymentRow({
        status: "pending",
        providerPaymentId: "provider-1",
      }),
      expected: "awaiting_provider",
    },
    {
      name: "a provider-held attempt without a confirmation page",
      latest: paymentRow({
        status: "pending",
        providerPaymentId: "provider-1",
        confirmationUrl: null,
      }),
      expected: "awaiting_provider",
    },
    {
      name: "a final decline",
      latest: paymentRow({ status: "failed", failureReason: "not_paid" }),
      expected: "declined",
    },
    {
      name: "a payment the provider cancelled",
      latest: paymentRow({
        status: "canceled",
        providerPaymentId: "provider-1",
        cancellationParty: "issuer",
        cancellationReason: "insufficient_funds",
      }),
      expected: "declined",
    },
    {
      name: "a succeeded attempt the subscription never advanced",
      latest: paymentRow({
        status: "succeeded",
        providerPaymentId: "provider-1",
      }),
      expected: "succeeded_unadvanced",
    },
    {
      name: "a succeeded attempt for a period the subscription has left",
      subscription: { periodIndex: 2 },
      latest: paymentRow({
        status: "succeeded",
        periodIndex: 1,
        providerPaymentId: "provider-1",
      }),
      expected: "stale",
    },
  ];

  for (const { name, subscription, latest, expected } of cases) {
    it("names " + expected + " for " + name, () => {
      const phase = phaseOf(subscriptionRow(subscription), latest);

      expect(phaseShape(phase)).toEqual({
        kind: expected,
        attemptId: latest ? latest.id : null,
      });
    });
  }

  it("carries the latest attempt row for every phase that has one", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("pending", "succeeded", "failed", "canceled"),
        fc.boolean(),
        (status, hasProviderId) => {
          const latest = paymentRow({
            status: status as PaymentRow["status"],
            providerPaymentId: hasProviderId ? "provider-1" : null,
          });

          const carriesTheRow =
            phaseShape(phaseOf(subscriptionRow(), latest)).attemptId ===
            latest.id;

          expect(carriesTheRow).toBe(true);
        },
      ),
    );
  });
});

describe("renewal attempt decision", () => {
  const cases: Array<{
    name: string;
    subscription?: Partial<SubscriptionRow>;
    latest?: PaymentRow;
    config?: Partial<RenewalAttemptConfig>;
    expected: ReturnType<typeof decisionShape>;
  }> = [
    {
      name: "creates the first attempt and its stable key",
      expected: {
        kind: "create",
        attempt: 1,
        idempotencyKey: renewalIdempotencyKey("subscription-1", 1, 1),
      },
    },
    {
      name: "reuses the unresolved timeout row and its key",
      latest: paymentRow({
        id: "timeout-row",
        status: "pending",
        providerPaymentId: null,
      }),
      expected: { kind: "reuse", paymentId: "timeout-row" },
    },
    {
      name: "skips an attempt the provider still holds",
      latest: paymentRow({
        status: "pending",
        providerPaymentId: "provider-1",
      }),
      expected: { kind: "skip", reason: "awaiting_provider" },
    },
    {
      name: "skips a succeeded attempt the subscription never advanced",
      latest: paymentRow({
        status: "succeeded",
        providerPaymentId: "provider-1",
      }),
      expected: { kind: "skip", reason: "already_succeeded" },
    },
    {
      name: "skips a succeeded attempt for a period the subscription left",
      subscription: { periodIndex: 2 },
      latest: paymentRow({
        status: "succeeded",
        periodIndex: 1,
        providerPaymentId: "provider-1",
      }),
      expected: { kind: "skip", reason: "stale_period" },
    },
    {
      name: "creates the next attempt with a retry key after a decline",
      latest: paymentRow({
        id: "declined-row",
        attempt: 2,
        status: "canceled",
        providerPaymentId: "provider-1",
        cancellationParty: "issuer",
        cancellationReason: "insufficient_funds",
      }),
      expected: {
        kind: "create",
        attempt: 3,
        idempotencyKey: renewalIdempotencyKey("subscription-1", 1, 3),
      },
    },
    {
      name: "skips while the shop is not configured",
      config: { configured: false },
      expected: { kind: "skip", reason: "not_configured" },
    },
    {
      name: "skips a test charge when test payments are not allowed",
      subscription: { isTest: true },
      expected: { kind: "skip", reason: "test_payment" },
    },
    {
      name: "skips a subscription whose period has not ended",
      subscription: { currentPeriodEnd: clock.plusDays(1) },
      expected: { kind: "skip", reason: "not_due" },
    },
    {
      name: "skips a past-due subscription whose retry is not due",
      subscription: {
        status: "past_due",
        nextRetryAt: clock.plusHours(1),
      },
      expected: { kind: "skip", reason: "not_due" },
    },
    {
      name: "skips a subscription that will not renew",
      subscription: { cancelAtPeriodEnd: true },
      expected: { kind: "skip", reason: "not_due" },
    },
    {
      name: "skips a subscription without a stored method",
      subscription: { paymentMethodId: null },
      expected: { kind: "skip", reason: "not_due" },
    },
  ];

  for (const entry of cases) {
    it("decides " + entry.name, () => {
      const decision = decisionOf(
        subscriptionRow(entry.subscription),
        entry.latest,
        entry.config,
      );

      expect(decisionShape(decision)).toEqual(entry.expected);
    });
  }

  it("allows a test subscription when test payments are allowed", () => {
    const decision = decisionOf(subscriptionRow({ isTest: true }), undefined, {
      allowTestPayments: true,
    });

    expect(decisionShape(decision)).toEqual({
      kind: "create",
      attempt: 1,
      idempotencyKey: renewalIdempotencyKey("subscription-1", 1, 1),
    });
  });

  it("numbers the next attempt from the declined one, with a fresh key", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 12 }), (attempt) => {
        const subscription = subscriptionRow({ periodIndex: 3 });
        const decision = decideRenewalAttempt(
          phaseOf(
            subscription,
            paymentRow({
              attempt,
              periodIndex: 4,
              status: "failed",
              failureReason: "not_paid",
            }),
          ),
          subscription,
          config(),
        );

        const freshKey =
          decision.kind === "create" &&
          decision.attempt === attempt + 1 &&
          decision.idempotencyKey ===
            renewalIdempotencyKey(subscription.id, 4, attempt + 1);

        expect(freshKey).toBe(true);
      }),
    );
  });
});

describe("renewal claim phase", () => {
  const cases: Array<{
    name: string;
    claimedAt: Date | null;
    expected: ReturnType<typeof renewalClaimPhase>;
  }> = [
    {
      name: "no claim",
      claimedAt: null,
      expected: { kind: "unclaimed" },
    },
    {
      name: "a claim made this instant",
      claimedAt: clock.now,
      expected: { kind: "claimed", claimedAt: clock.now },
    },
    {
      name: "a claim one millisecond inside the lease",
      claimedAt: clock.plusMs(-RENEWAL_CLAIM_LEASE_MS + 1),
      expected: {
        kind: "claimed",
        claimedAt: clock.plusMs(-RENEWAL_CLAIM_LEASE_MS + 1),
      },
    },
    {
      name: "a claim exactly one lease old",
      claimedAt: clock.plusMs(-RENEWAL_CLAIM_LEASE_MS),
      expected: {
        kind: "claimed",
        claimedAt: clock.plusMs(-RENEWAL_CLAIM_LEASE_MS),
      },
    },
    {
      name: "a claim one millisecond past the lease",
      claimedAt: clock.plusMs(-RENEWAL_CLAIM_LEASE_MS - 1),
      expected: {
        kind: "lease_expired",
        claimedAt: clock.plusMs(-RENEWAL_CLAIM_LEASE_MS - 1),
      },
    },
    {
      name: "a claim far older than the lease",
      claimedAt: clock.plusDays(-1),
      expected: { kind: "lease_expired", claimedAt: clock.plusDays(-1) },
    },
  ];

  for (const { name, claimedAt, expected } of cases) {
    it("names " + expected.kind + " for " + name, () => {
      expect(
        renewalClaimPhase(
          subscriptionRow({ renewalClaimedAt: claimedAt }),
          clock.now,
        ),
      ).toEqual(expected);
    });
  }

  it("keeps the lease a property of the claim, not of the status", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4 * 60 * 60 * 1000 }), (age) => {
        const phase = renewalClaimPhase(
          subscriptionRow({ renewalClaimedAt: clock.plusMs(-age) }),
          clock.now,
        );

        const leaseHolds =
          phase.kind ===
          (age <= RENEWAL_CLAIM_LEASE_MS ? "claimed" : "lease_expired");

        expect(leaseHolds).toBe(true);
      }),
    );
  });

  it("keeps the lease at five minutes", () => {
    expect(RENEWAL_CLAIM_LEASE_MS).toBe(5 * 60 * 1000);
  });
});
