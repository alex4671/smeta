process.env.DATABASE_URL = ":memory:";

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { proAnnual as annual, proMonthly as monthly } from "./billing-fixtures";
import {
  SUBSCRIPTION_PHASE_NAMES,
  transitionSubscription,
  type SubscriptionEvent,
  type SubscriptionRow,
} from "../../app/lib/billing/subscription.server";

const now = new Date("2026-05-01T10:00:00.000Z");
const dunningDays = 3;

function subscriptionRow(
  overrides: Partial<SubscriptionRow> = {},
): SubscriptionRow {
  return {
    id: "subscription-1",
    userId: "user-1",
    planId: "pro-monthly",
    status: "incomplete",
    amountMinor: monthly.amountMinor,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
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
    retryCount: 0,
    nextRetryAt: null,
    lastFailureReason: null,
    renewalClaimedAt: null,
    isTest: false,
    canceledAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

const savedMethod = {
  id: "method-new",
  card: {
    last4: "5555",
    brand: "Mastercard",
    expiryMonth: 2,
    expiryYear: 2031,
  },
};

const checkout: SubscriptionEvent = {
  type: "checkout_prepared",
  plan: monthly,
  now,
};
const recoveryCheckout: SubscriptionEvent = {
  type: "recovery_checkout_prepared",
  plan: annual,
  now,
};
const initialPaid: SubscriptionEvent = {
  type: "initial_payment_succeeded",
  now,
  isTest: false,
  method: savedMethod,
  plan: monthly,
};

function transition(
  row: SubscriptionRow | null,
  event: SubscriptionEvent = checkout,
) {
  return transitionSubscription({ row, event, dunningDays });
}

describe("subscription start transition", () => {
  describe("checkout_prepared", () => {
    const appliedCases: Array<{
      name: string;
      row: SubscriptionRow | null;
      patch: Record<string, unknown>;
    }> = [
      {
        name: "a brand-new subscription",
        row: null,
        patch: {
          planId: "pro-monthly",
          status: "incomplete",
          amountMinor: monthly.amountMinor,
          currency: "RUB",
          interval: "month",
          intervalMonths: 1,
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
          retryCount: 0,
          nextRetryAt: null,
          lastFailureReason: null,
          renewalClaimedAt: null,
          isTest: false,
          canceledAt: null,
          updatedAt: now,
        },
      },
      {
        name: "an incomplete row with stale bookkeeping",
        row: subscriptionRow({
          paymentMethodId: "method-old",
          cardLast4: "1111",
          retryCount: 2,
          nextRetryAt: new Date("2026-05-02T10:00:00.000Z"),
          lastFailureReason: "insufficient_funds",
          canceledAt: new Date("2026-04-01T10:00:00.000Z"),
        }),
        patch: {
          status: "incomplete",
          paymentMethodId: null,
          cardLast4: null,
          cardExpiryMonth: null,
          cardExpiryYear: null,
          retryCount: 0,
          nextRetryAt: null,
          lastFailureReason: null,
          canceledAt: null,
          updatedAt: now,
        },
      },
      {
        name: "a cancelled row starting over",
        row: subscriptionRow({
          status: "canceled",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: new Date("2026-04-01T10:00:00.000Z"),
        }),
        patch: {
          status: "incomplete",
          currentPeriodStart: null,
          currentPeriodEnd: null,
          periodIndex: 0,
          cancelAtPeriodEnd: false,
          canceledAt: null,
        },
      },
      {
        name: "a suspended row starting over",
        row: subscriptionRow({ status: "suspended" }),
        patch: { status: "incomplete" },
      },
      {
        name: "a rebind-required row starting over",
        row: subscriptionRow({ status: "rebind_required" }),
        patch: { status: "incomplete" },
      },
    ];

    for (const entry of appliedCases) {
      it("resets " + entry.name + " to incomplete", () => {
        const outcome = transition(entry.row);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe("incomplete");
        expect(outcome.next.patch).toMatchObject(entry.patch);
      });
    }

    it("refuses an active subscription", () => {
      const outcome = transition(subscriptionRow({ status: "active" }));

      expect(outcome).toEqual({ applied: false, reason: "already_active" });
    });

    it("refuses past due, which needs the recovery event", () => {
      const outcome = transition(subscriptionRow({ status: "past_due" }));

      expect(outcome).toEqual({
        applied: false,
        reason: "recovery_required",
      });
    });
  });

  describe("recovery_checkout_prepared", () => {
    const cases: Array<{
      name: string;
      row: SubscriptionRow;
      phase: string;
    }> = [
      {
        name: "a past-due row inside its dunning window",
        row: subscriptionRow({
          status: "past_due",
          paymentMethodId: "method-old",
          currentPeriodEnd: new Date("2026-04-30T10:00:00.000Z"),
        }),
        phase: "past_due",
      },
      {
        name: "a cancelling past-due row",
        row: subscriptionRow({
          status: "past_due",
          paymentMethodId: "method-old",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: new Date("2026-04-30T10:00:00.000Z"),
        }),
        phase: "past_due_cancelling",
      },
      {
        name: "a card-free past-due row",
        row: subscriptionRow({
          status: "past_due",
          currentPeriodEnd: new Date("2026-04-30T10:00:00.000Z"),
        }),
        phase: "past_due_no_payment_method",
      },
      {
        name: "a past-due row whose dunning window has ended",
        row: subscriptionRow({
          status: "past_due",
          paymentMethodId: "method-old",
          currentPeriodEnd: new Date("2026-04-27T10:00:00.000Z"),
        }),
        phase: "suspended",
      },
    ];

    for (const entry of cases) {
      it("only records the intent for " + entry.name, () => {
        const outcome = transition(entry.row, recoveryCheckout);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe(entry.phase);
        // The plan terms move only when the recovery payment succeeds; an
        // abandoned provider page must not change the next charge.
        expect(Object.keys(outcome.next.patch)).toEqual(["updatedAt"]);
      });
    }

    it("has no subscription to recover", () => {
      const outcome = transition(null, recoveryCheckout);

      expect(outcome).toEqual({ applied: false, reason: "no_subscription" });
    });

    const rejectedStatuses = [
      "incomplete",
      "active",
      "suspended",
      "rebind_required",
      "canceled",
    ] as const;

    for (const status of rejectedStatuses) {
      it("refuses recovery from " + status, () => {
        const outcome = transition(
          subscriptionRow({ status }),
          recoveryCheckout,
        );

        expect(outcome).toEqual({
          applied: false,
          reason: "not_recoverable",
        });
      });
    }
  });

  describe("initial_payment_succeeded", () => {
    it("starts an incomplete subscription now at index zero", () => {
      const outcome = transition(subscriptionRow(), initialPaid);

      expect(outcome.applied).toBe(true);

      if (!outcome.applied) return;

      expect(outcome.next.phase).toBe("active");
      expect(outcome.next.patch).toMatchObject({
        status: "active",
        periodIndex: 0,
        cancelAtPeriodEnd: false,
        paymentMethodId: "method-new",
        cardLast4: "5555",
        cardBrand: "Mastercard",
        cardExpiryMonth: 2,
        cardExpiryYear: 2031,
        isTest: false,
        canceledAt: null,
        retryCount: 0,
        nextRetryAt: null,
        lastFailureReason: null,
        renewalClaimedAt: null,
        updatedAt: now,
      });
      expect(outcome.next.patch).toMatchObject({
        currentPeriodStart: now,
        currentPeriodEnd: new Date("2026-06-01T10:00:00.000Z"),
      });
    });

    it("recovers a past-due subscription with the new card and no retry left", () => {
      const outcome = transition(
        subscriptionRow({
          status: "past_due",
          planId: "pro-annual",
          amountMinor: annual.amountMinor,
          interval: "year",
          intervalMonths: 12,
          currentPeriodStart: new Date("2026-03-01T10:00:00.000Z"),
          currentPeriodEnd: new Date("2026-04-01T10:00:00.000Z"),
          paymentMethodId: "method-old",
          cardLast4: "1111",
          cardBrand: "Visa",
          cardExpiryMonth: 1,
          cardExpiryYear: 2030,
          retryCount: 2,
          nextRetryAt: new Date("2026-05-02T10:00:00.000Z"),
          lastFailureReason: "insufficient_funds",
          cancelAtPeriodEnd: true,
          canceledAt: new Date("2026-04-01T10:00:00.000Z"),
        }),
        initialPaid,
      );

      expect(outcome.applied).toBe(true);

      if (!outcome.applied) return;

      expect(outcome.next.phase).toBe("active");
      expect(outcome.next.patch).toMatchObject({
        status: "active",
        periodIndex: 0,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        paymentMethodId: "method-new",
        cardLast4: "5555",
        cardBrand: "Mastercard",
        retryCount: 0,
        nextRetryAt: null,
        lastFailureReason: null,
      });
      expect(outcome.next.patch).toMatchObject({
        currentPeriodStart: now,
        // The payment's plan (monthly), not the old annual row, owns the term.
        currentPeriodEnd: new Date("2026-06-01T10:00:00.000Z"),
      });
    });

    it("keeps an active subscription active without a second period", () => {
      const row = subscriptionRow({
        status: "active",
        currentPeriodStart: new Date("2026-04-01T10:00:00.000Z"),
        currentPeriodEnd: new Date("2026-05-01T10:00:00.000Z"),
        periodIndex: 2,
      });

      const outcome = transition(row, initialPaid);

      expect(outcome.applied).toBe(true);

      if (!outcome.applied) return;

      expect(outcome.next.phase).toBe("active");
      expect(outcome.next.patch).toEqual({});
    });

    it("has no subscription to activate", () => {
      const outcome = transition(null, initialPaid);

      expect(outcome).toEqual({ applied: false, reason: "no_subscription" });
    });

    for (const status of [
      "canceled",
      "suspended",
      "rebind_required",
    ] as const) {
      it("does not revive a " + status + " subscription", () => {
        const outcome = transition(subscriptionRow({ status }), initialPaid);

        expect(outcome).toEqual({
          applied: false,
          reason: "already_stopped",
        });
      });
    }

    it("keeps a stop recorded on an incomplete checkout through its late payment", () => {
      const stoppedAt = new Date("2026-04-20T10:00:00.000Z");
      const outcome = transition(
        subscriptionRow({
          status: "incomplete",
          cancelAtPeriodEnd: true,
          canceledAt: stoppedAt,
        }),
        initialPaid,
      );

      expect(outcome.applied).toBe(true);

      if (!outcome.applied) return;

      expect(outcome.next.patch).toMatchObject({
        status: "active",
        cancelAtPeriodEnd: true,
        canceledAt: stoppedAt,
      });
    });

    it("writes the plan the payment actually bought", () => {
      const outcome = transition(
        subscriptionRow({
          status: "incomplete",
          planId: "pro-monthly",
          amountMinor: monthly.amountMinor,
          interval: "month",
          intervalMonths: 1,
        }),
        { ...initialPaid, plan: annual },
      );

      expect(outcome.applied).toBe(true);

      if (!outcome.applied) return;

      expect(outcome.next.patch).toMatchObject({
        planId: "pro-annual",
        amountMinor: annual.amountMinor,
        interval: "year",
        intervalMonths: 12,
        currentPeriodStart: now,
        currentPeriodEnd: new Date("2027-05-01T10:00:00.000Z"),
      });
    });
  });

  it("logs no next state on any rejected transition", () => {
    const statuses = [
      "incomplete",
      "active",
      "past_due",
      "suspended",
      "rebind_required",
      "canceled",
    ] as const;
    const events = [checkout, recoveryCheckout, initialPaid];

    fc.assert(
      fc.property(
        fc.constantFrom(...statuses),
        fc.boolean(),
        fc.option(fc.constant("method-1"), { nil: null }),
        (status, cancelAtPeriodEnd, paymentMethodId) => {
          const row = subscriptionRow({
            status,
            cancelAtPeriodEnd,
            paymentMethodId,
          });

          const leaked = events
            .map((event) => transition(row, event))
            .filter((outcome) => !outcome.applied && "next" in outcome);

          expect(leaked).toEqual([]);
        },
      ),
    );
  });

  it("only ever applies a named Subscription phase", () => {
    const statuses = [
      "incomplete",
      "active",
      "past_due",
      "suspended",
      "rebind_required",
      "canceled",
    ] as const;
    const events = [checkout, recoveryCheckout, initialPaid];

    fc.assert(
      fc.property(
        fc.constantFrom(...statuses),
        fc.boolean(),
        fc.option(fc.constant("method-1"), { nil: null }),
        fc.option(
          fc.integer({
            min: now.getTime() - 40 * 24 * 60 * 60 * 1000,
            max: now.getTime() + 40 * 24 * 60 * 60 * 1000,
          }),
          { nil: null },
        ),
        (status, cancelAtPeriodEnd, paymentMethodId, periodEndMs) => {
          const row = subscriptionRow({
            status,
            cancelAtPeriodEnd,
            paymentMethodId,
            currentPeriodEnd:
              periodEndMs === null ? null : new Date(periodEndMs),
          });

          const unknown = events
            .map((event) => transition(row, event))
            .filter(
              (outcome) =>
                outcome.applied &&
                !SUBSCRIPTION_PHASE_NAMES.includes(outcome.next.phase),
            );

          expect(unknown).toEqual([]);
        },
      ),
    );
  });

  it("never revives a stopped subscription through any start event", () => {
    for (const status of [
      "canceled",
      "suspended",
      "rebind_required",
    ] as const) {
      const stopped = subscriptionRow({ status });

      expect(transition(stopped, initialPaid).applied).toBe(false);
    }
  });
});
