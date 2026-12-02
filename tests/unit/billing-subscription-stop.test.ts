import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  SUBSCRIPTION_PHASE_NAMES,
  accountDeletionPhase,
  resumeCheck,
  subscriptionPhase,
  transitionSubscription,
  type AccountDeletionPhase,
  type SubscriptionEvent,
  type SubscriptionRow,
} from "../../app/lib/billing/subscription.server";
import { formatRuDate } from "../../app/lib/utils/dates";
import { fixedClock, testBillingConfig } from "../helpers/fixed-clock";

const clock = fixedClock();
const config = testBillingConfig();
const DAY_MS = 24 * 60 * 60 * 1000;
const now = clock.now;
const dunningDays = config.dunningDays;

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
    currentPeriodStart: clock.plusDays(-10),
    currentPeriodEnd: clock.plusDays(20),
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
    createdAt: clock.plusDays(-40),
    updatedAt: clock.plusDays(-10),
    ...overrides,
  };
}

const event = {
  cancel: { type: "cancel_requested", now } as SubscriptionEvent,
  cancelNow: { type: "cancel_now", now } as SubscriptionEvent,
  resume: { type: "resume_requested", now } as SubscriptionEvent,
  removeMethod: { type: "payment_method_removed", now } as SubscriptionEvent,
  periodEnded: { type: "period_ended", now } as SubscriptionEvent,
  windowEnded: { type: "dunning_window_ended", now } as SubscriptionEvent,
  cleanup: { type: "account_deletion_cleanup", now } as SubscriptionEvent,
};

function transition(row: SubscriptionRow | null, stop: SubscriptionEvent) {
  return transitionSubscription({ row, event: stop, dunningDays });
}

function phaseOf(row: SubscriptionRow) {
  return subscriptionPhase(row, { now, dunningDays }).name;
}

const CLOCK_ENDED = clock.plusDays(-1);
const WINDOW_END = clock.plusDays(-2);

describe("subscription stop transition", () => {
  describe("cancel_requested", () => {
    const appliedCases: Array<{
      name: string;
      row: SubscriptionRow;
      phase: string;
      canceledAt: Date;
    }> = [
      {
        name: "an active subscription",
        row: subscriptionRow(),
        phase: "active_cancelling",
        canceledAt: now,
      },
      {
        name: "an active subscription with a stored cancellation time",
        row: subscriptionRow({ canceledAt: clock.plusDays(-3) }),
        phase: "active_cancelling",
        canceledAt: clock.plusDays(-3),
      },
      {
        name: "a repeat on an already cancelling subscription",
        row: subscriptionRow({
          cancelAtPeriodEnd: true,
          canceledAt: clock.plusDays(-3),
        }),
        phase: "active_cancelling",
        canceledAt: clock.plusDays(-3),
      },
      {
        name: "a past-due subscription",
        row: subscriptionRow({
          status: "past_due",
          currentPeriodEnd: WINDOW_END,
          nextRetryAt: clock.plusDays(1),
        }),
        phase: "past_due_cancelling",
        canceledAt: now,
      },
      {
        name: "a repeat on an already cancelling past-due subscription",
        row: subscriptionRow({
          status: "past_due",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: WINDOW_END,
          canceledAt: clock.plusDays(-3),
        }),
        phase: "past_due_cancelling",
        canceledAt: clock.plusDays(-3),
      },
      {
        name: "a card-free past-due subscription",
        row: subscriptionRow({
          status: "past_due",
          paymentMethodId: null,
          currentPeriodEnd: WINDOW_END,
        }),
        phase: "past_due_no_payment_method",
        canceledAt: now,
      },
      {
        name: "an unpaid checkout",
        row: subscriptionRow({
          status: "incomplete",
          paymentMethodId: null,
          currentPeriodStart: null,
          currentPeriodEnd: null,
        }),
        phase: "incomplete",
        canceledAt: now,
      },
      {
        name: "a suspended subscription",
        row: subscriptionRow({ status: "suspended" }),
        phase: "suspended",
        canceledAt: now,
      },
      {
        name: "a rebind-required subscription",
        row: subscriptionRow({
          status: "rebind_required",
          paymentMethodId: null,
        }),
        phase: "rebind_required",
        canceledAt: now,
      },
      {
        name: "an already canceled subscription",
        row: subscriptionRow({
          status: "canceled",
          canceledAt: clock.plusDays(-3),
        }),
        phase: "canceled",
        canceledAt: clock.plusDays(-3),
      },
      {
        name: "a cancelling subscription whose period has already ended",
        row: subscriptionRow({
          cancelAtPeriodEnd: true,
          currentPeriodEnd: CLOCK_ENDED,
        }),
        phase: "canceled",
        canceledAt: now,
      },
    ];

    for (const entry of appliedCases) {
      it("applies cancel-at-period-end to " + entry.name, () => {
        const outcome = transition(entry.row, event.cancel);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe(entry.phase);
        expect(new Set(Object.keys(outcome.next.patch))).toEqual(
          new Set(["cancelAtPeriodEnd", "canceledAt", "updatedAt"]),
        );
        expect(outcome.next.patch).toMatchObject({
          cancelAtPeriodEnd: true,
          canceledAt: entry.canceledAt,
          updatedAt: now,
        });
        expect(phaseOf({ ...entry.row, ...outcome.next.patch })).toBe(
          entry.phase,
        );
      });
    }

    it("keeps a terminal subscription terminal while recording the intent", () => {
      for (const status of [
        "incomplete",
        "suspended",
        "rebind_required",
        "canceled",
      ] as const) {
        const row = subscriptionRow({ status });
        const outcome = transition(row, event.cancel);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe(status);
        expect(phaseOf({ ...row, ...outcome.next.patch })).toBe(status);
      }
    });

    it("has no subscription to cancel", () => {
      expect(transition(null, event.cancel)).toEqual({
        applied: false,
        reason: "no_subscription",
      });
    });
  });

  describe("cancel_now", () => {
    const appliedCases: Array<{
      name: string;
      row: SubscriptionRow;
      canceledAt: Date;
    }> = [
      {
        name: "an active subscription",
        row: subscriptionRow(),
        canceledAt: now,
      },
      {
        name: "a cancelling subscription reusing the stored time",
        row: subscriptionRow({
          cancelAtPeriodEnd: true,
          canceledAt: clock.plusDays(-3),
        }),
        canceledAt: clock.plusDays(-3),
      },
      {
        name: "a past-due subscription",
        row: subscriptionRow({
          status: "past_due",
          currentPeriodEnd: WINDOW_END,
        }),
        canceledAt: now,
      },
      {
        name: "a card-free past-due subscription",
        row: subscriptionRow({
          status: "past_due",
          paymentMethodId: null,
          currentPeriodEnd: WINDOW_END,
        }),
        canceledAt: now,
      },
      {
        name: "an unpaid checkout",
        row: subscriptionRow({
          status: "incomplete",
          paymentMethodId: null,
          currentPeriodStart: null,
          currentPeriodEnd: null,
        }),
        canceledAt: now,
      },
      {
        name: "a suspended subscription",
        row: subscriptionRow({ status: "suspended" }),
        canceledAt: now,
      },
      {
        name: "a rebind-required subscription",
        row: subscriptionRow({
          status: "rebind_required",
          paymentMethodId: null,
        }),
        canceledAt: now,
      },
    ];

    for (const entry of appliedCases) {
      it("stops " + entry.name + " and forgets the method", () => {
        const outcome = transition(entry.row, event.cancelNow);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe("canceled");
        expect(new Set(Object.keys(outcome.next.patch))).toEqual(
          new Set([
            "status",
            "cancelAtPeriodEnd",
            "paymentMethodId",
            "cardLast4",
            "cardBrand",
            "cardExpiryMonth",
            "cardExpiryYear",
            "nextRetryAt",
            "lastFailureReason",
            "renewalClaimedAt",
            "canceledAt",
            "updatedAt",
          ]),
        );
        expect(outcome.next.patch).toMatchObject({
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
          canceledAt: entry.canceledAt,
          updatedAt: now,
        });
      });
    }

    it("is harmless to repeat on a canceled subscription", () => {
      const outcome = transition(
        subscriptionRow({ status: "canceled", canceledAt: clock.plusDays(-3) }),
        event.cancelNow,
      );

      expect(outcome).toEqual({ applied: false, reason: "already_stopped" });
    });

    it("has no subscription to stop", () => {
      expect(transition(null, event.cancelNow)).toEqual({
        applied: false,
        reason: "no_subscription",
      });
    });
  });

  describe("resume_requested", () => {
    const appliedCases: Array<{
      name: string;
      row: SubscriptionRow;
      phase: string;
    }> = [
      {
        name: "a cancelling active subscription",
        row: subscriptionRow({
          cancelAtPeriodEnd: true,
          canceledAt: clock.plusDays(-3),
        }),
        phase: "active",
      },
      {
        name: "a cancelling past-due subscription inside the window",
        row: subscriptionRow({
          status: "past_due",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: clock.plusDays(-2),
        }),
        phase: "past_due",
      },
    ];

    for (const entry of appliedCases) {
      it("resumes " + entry.name, () => {
        const outcome = transition(entry.row, event.resume);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe(entry.phase);
        expect(new Set(Object.keys(outcome.next.patch))).toEqual(
          new Set(["cancelAtPeriodEnd", "canceledAt", "updatedAt"]),
        );
        expect(outcome.next.patch).toMatchObject({
          cancelAtPeriodEnd: false,
          canceledAt: null,
          updatedAt: now,
        });
      });
    }

    const rejectedCases: Array<{
      name: string;
      row: SubscriptionRow;
      reason: string;
    }> = [
      {
        name: "an active subscription that is not cancelling",
        row: subscriptionRow(),
        reason: "not_cancelled",
      },
      {
        name: "a past-due subscription that is not cancelling",
        row: subscriptionRow({
          status: "past_due",
          currentPeriodEnd: WINDOW_END,
        }),
        reason: "not_cancelled",
      },
      {
        name: "a cancelling row without a payment method",
        row: subscriptionRow({
          cancelAtPeriodEnd: true,
          paymentMethodId: null,
        }),
        reason: "no_payment_method",
      },
      {
        name: "a card-free past-due row",
        row: subscriptionRow({
          status: "past_due",
          paymentMethodId: null,
          currentPeriodEnd: WINDOW_END,
        }),
        reason: "no_payment_method",
      },
      {
        name: "an active subscription whose period has ended",
        row: subscriptionRow({
          cancelAtPeriodEnd: true,
          currentPeriodEnd: CLOCK_ENDED,
        }),
        reason: "period_ended",
      },
      {
        name: "a past-due subscription exactly at the end of the window",
        row: subscriptionRow({
          status: "past_due",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: new Date(now.getTime() - dunningDays * DAY_MS),
        }),
        reason: "period_ended",
      },
      {
        name: "a past-due subscription outside the window",
        row: subscriptionRow({
          status: "past_due",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: clock.plusDays(-8),
        }),
        reason: "period_ended",
      },
      {
        name: "an incomplete subscription",
        row: subscriptionRow({
          status: "incomplete",
          paymentMethodId: null,
        }),
        reason: "not_resumable",
      },
      {
        name: "a suspended subscription",
        row: subscriptionRow({
          status: "suspended",
          cancelAtPeriodEnd: true,
        }),
        reason: "not_resumable",
      },
      {
        name: "a rebind-required subscription",
        row: subscriptionRow({
          status: "rebind_required",
          paymentMethodId: null,
        }),
        reason: "not_resumable",
      },
      {
        name: "a canceled subscription",
        row: subscriptionRow({
          status: "canceled",
          cancelAtPeriodEnd: true,
          canceledAt: clock.plusDays(-3),
        }),
        reason: "not_resumable",
      },
    ];

    for (const entry of rejectedCases) {
      it("refuses to resume " + entry.name, () => {
        const outcome = transition(entry.row, event.resume);

        expect(outcome).toEqual({ applied: false, reason: entry.reason });
      });
    }

    it("has no subscription to resume", () => {
      expect(transition(null, event.resume)).toEqual({
        applied: false,
        reason: "no_subscription",
      });
    });

    it("answers the resume check with the same reasons as the machine", () => {
      const rows = [
        subscriptionRow(),
        subscriptionRow({ cancelAtPeriodEnd: true }),
        subscriptionRow({ cancelAtPeriodEnd: true, paymentMethodId: null }),
        subscriptionRow({ status: "past_due", currentPeriodEnd: WINDOW_END }),
        subscriptionRow({
          status: "past_due",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: WINDOW_END,
        }),
        subscriptionRow({
          status: "past_due",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: new Date(now.getTime() - dunningDays * DAY_MS),
        }),
        subscriptionRow({ status: "suspended" }),
        subscriptionRow({ status: "rebind_required", paymentMethodId: null }),
        subscriptionRow({ status: "canceled" }),
      ];

      for (const row of rows) {
        const check = resumeCheck(
          subscriptionPhase(row, { now, dunningDays }),
          row,
          now,
          dunningDays,
        );
        const outcome = transition(row, event.resume);

        expect(check.ok).toBe(outcome.applied);
        expect(check.ok ? null : check.reason).toBe(
          outcome.applied ? null : outcome.reason,
        );
      }
    });
  });

  describe("payment_method_removed", () => {
    const appliedCases: Array<{
      name: string;
      row: SubscriptionRow;
      phase: string;
      canceledAt: Date;
    }> = [
      {
        name: "an active subscription",
        row: subscriptionRow(),
        phase: "active_cancelling",
        canceledAt: now,
      },
      {
        name: "a repeat on a card-free active subscription",
        row: subscriptionRow({
          cancelAtPeriodEnd: true,
          paymentMethodId: null,
          cardLast4: null,
          cardBrand: null,
          cardExpiryMonth: null,
          cardExpiryYear: null,
          canceledAt: clock.plusDays(-3),
        }),
        phase: "active_cancelling",
        canceledAt: clock.plusDays(-3),
      },
      {
        name: "a past-due subscription",
        row: subscriptionRow({
          status: "past_due",
          currentPeriodEnd: WINDOW_END,
        }),
        phase: "past_due_no_payment_method",
        canceledAt: now,
      },
      {
        name: "a canceled subscription",
        row: subscriptionRow({
          status: "canceled",
          canceledAt: clock.plusDays(-3),
        }),
        phase: "canceled",
        canceledAt: clock.plusDays(-3),
      },
    ];

    for (const entry of appliedCases) {
      it("removes the method of " + entry.name, () => {
        const outcome = transition(entry.row, event.removeMethod);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe(entry.phase);
        expect(new Set(Object.keys(outcome.next.patch))).toEqual(
          new Set([
            "paymentMethodId",
            "cardLast4",
            "cardBrand",
            "cardExpiryMonth",
            "cardExpiryYear",
            "cancelAtPeriodEnd",
            "canceledAt",
            "updatedAt",
          ]),
        );
        expect(outcome.next.patch).toMatchObject({
          paymentMethodId: null,
          cardLast4: null,
          cardBrand: null,
          cardExpiryMonth: null,
          cardExpiryYear: null,
          cancelAtPeriodEnd: true,
          canceledAt: entry.canceledAt,
          updatedAt: now,
        });
      });
    }

    it("has no subscription whose method could be removed", () => {
      expect(transition(null, event.removeMethod)).toEqual({
        applied: false,
        reason: "no_subscription",
      });
    });
  });

  describe("period_ended", () => {
    it("settles a cancelling subscription at the exact period end", () => {
      const row = subscriptionRow({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: now,
      });
      const outcome = transition(row, event.periodEnded);

      expect(outcome.applied).toBe(true);

      if (!outcome.applied) return;

      expect(outcome.next.phase).toBe("canceled");
      expect(new Set(Object.keys(outcome.next.patch))).toEqual(
        new Set([
          "status",
          "paymentMethodId",
          "cardLast4",
          "cardBrand",
          "cardExpiryMonth",
          "cardExpiryYear",
          "canceledAt",
          "updatedAt",
        ]),
      );
      expect(outcome.next.patch).toMatchObject({
        status: "canceled",
        canceledAt: now,
        updatedAt: now,
      });
    });

    const rejected: Array<[string, SubscriptionRow, string]> = [
      [
        "a cancelling row one millisecond before its period end",
        subscriptionRow({
          cancelAtPeriodEnd: true,
          currentPeriodEnd: new Date(now.getTime() + 1),
        }),
        "not_due",
      ],
      [
        "an active row that is not cancelling",
        subscriptionRow({ currentPeriodEnd: CLOCK_ENDED }),
        "not_cancelled",
      ],
      [
        "a past-due row",
        subscriptionRow({
          status: "past_due",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: CLOCK_ENDED,
        }),
        "not_due",
      ],
      ["a suspended row", subscriptionRow({ status: "suspended" }), "not_due"],
    ];

    for (const [name, row, reason] of rejected) {
      it("does not settle " + name, () => {
        expect(transition(row, event.periodEnded)).toEqual({
          applied: false,
          reason,
        });
      });
    }

    it("has no subscription to settle", () => {
      expect(transition(null, event.periodEnded)).toEqual({
        applied: false,
        reason: "no_subscription",
      });
    });
  });

  describe("dunning_window_ended", () => {
    const settled = [
      subscriptionRow({
        status: "past_due",
        currentPeriodEnd: new Date(now.getTime() - dunningDays * DAY_MS),
      }),
      subscriptionRow({
        status: "past_due",
        cancelAtPeriodEnd: true,
        currentPeriodEnd: new Date(now.getTime() - dunningDays * DAY_MS),
      }),
      subscriptionRow({
        status: "past_due",
        paymentMethodId: null,
        currentPeriodEnd: new Date(now.getTime() - dunningDays * DAY_MS),
      }),
    ];

    for (const row of settled) {
      it("suspends a past-due row at the exact end of its window", () => {
        const outcome = transition(row, event.windowEnded);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe("suspended");
        expect(new Set(Object.keys(outcome.next.patch))).toEqual(
          new Set(["status", "nextRetryAt", "updatedAt"]),
        );
        expect(outcome.next.patch).toMatchObject({
          status: "suspended",
          nextRetryAt: null,
          updatedAt: now,
        });
      });
    }

    const rejected: Array<[string, SubscriptionRow, string]> = [
      [
        "a past-due row one millisecond before the end of the window",
        subscriptionRow({
          status: "past_due",
          currentPeriodEnd: new Date(now.getTime() - dunningDays * DAY_MS + 1),
        }),
        "not_due",
      ],
      [
        "an active row",
        subscriptionRow({ currentPeriodEnd: CLOCK_ENDED }),
        "not_due",
      ],
      ["a suspended row", subscriptionRow({ status: "suspended" }), "not_due"],
    ];

    for (const [name, row, reason] of rejected) {
      it("does not suspend " + name, () => {
        expect(transition(row, event.windowEnded)).toEqual({
          applied: false,
          reason,
        });
      });
    }

    it("has no subscription to suspend", () => {
      expect(transition(null, event.windowEnded)).toEqual({
        applied: false,
        reason: "no_subscription",
      });
    });
  });

  describe("account_deletion_cleanup", () => {
    const time = subscriptionRow({
      status: "past_due",
      currentPeriodEnd: WINDOW_END,
      nextRetryAt: clock.plusDays(1),
      lastFailureReason: "insufficient_funds",
      canceledAt: clock.plusDays(-3),
    });
    const cases: Array<[string, SubscriptionRow]> = [
      ["an active subscription", subscriptionRow()],
      ["a suspended subscription", subscriptionRow({ status: "suspended" })],
      [
        "a rebind-required subscription",
        subscriptionRow({ status: "rebind_required", paymentMethodId: null }),
      ],
      [
        "an already canceled subscription",
        subscriptionRow({
          status: "canceled",
          canceledAt: clock.plusDays(-3),
        }),
      ],
      ["a subscription with retry bookkeeping", time],
    ];

    for (const [name, row] of cases) {
      it("cleans up " + name, () => {
        const outcome = transition(row, event.cleanup);

        expect(outcome.applied).toBe(true);

        if (!outcome.applied) return;

        expect(outcome.next.phase).toBe("canceled");
        expect(new Set(Object.keys(outcome.next.patch))).toEqual(
          new Set([
            "status",
            "cancelAtPeriodEnd",
            "paymentMethodId",
            "cardLast4",
            "cardBrand",
            "cardExpiryMonth",
            "cardExpiryYear",
            "canceledAt",
            "updatedAt",
          ]),
        );
        expect(outcome.next.patch).toMatchObject({
          status: "canceled",
          cancelAtPeriodEnd: true,
          paymentMethodId: null,
          cardLast4: null,
          cardBrand: null,
          cardExpiryMonth: null,
          cardExpiryYear: null,
          canceledAt: row.canceledAt ?? now,
          updatedAt: now,
        });
        // Cleanup deliberately leaves the retry trail alone, unlike cancel-now.
        expect(outcome.next.patch).not.toHaveProperty("nextRetryAt");
        expect(outcome.next.patch).not.toHaveProperty("lastFailureReason");
      });
    }

    it("has no subscription to clean up", () => {
      expect(transition(null, event.cleanup)).toEqual({
        applied: false,
        reason: "no_subscription",
      });
    });
  });

  it("repeats a cancel without moving the cancellation time again", () => {
    const first = transition(subscriptionRow(), event.cancel);
    if (!first.applied || first.next.event !== "cancel_requested") {
      throw new Error("expected a cancellation");
    }

    const canceledRow = { ...subscriptionRow(), ...first.next.patch };
    const second = transition(canceledRow, event.cancel);

    expect(second.applied).toBe(true);

    if (!second.applied) return;

    expect(second.next.patch).toMatchObject({
      cancelAtPeriodEnd: true,
      canceledAt: first.next.patch.canceledAt,
    });
  });

  it("repeats a method removal without moving the cancellation time again", () => {
    const first = transition(subscriptionRow(), event.removeMethod);
    if (!first.applied || first.next.event !== "payment_method_removed") {
      throw new Error("expected a removal");
    }

    const stripped = { ...subscriptionRow(), ...first.next.patch };
    const second = transition(stripped, event.removeMethod);

    expect(second.applied).toBe(true);

    if (!second.applied) return;

    expect(second.next.patch).toMatchObject({
      paymentMethodId: null,
      cancelAtPeriodEnd: true,
      canceledAt: first.next.patch.canceledAt,
    });
  });

  it("does not resume twice without a new cancellation", () => {
    const first = transition(
      subscriptionRow({ cancelAtPeriodEnd: true }),
      event.resume,
    );
    if (!first.applied || first.next.event !== "resume_requested") {
      throw new Error("expected a resume");
    }

    const resumed = { ...subscriptionRow(), ...first.next.patch };
    const second = transition(resumed, event.resume);

    expect(second).toEqual({ applied: false, reason: "not_cancelled" });
  });
});

function randomRow(
  status: SubscriptionRow["status"],
  cancelAtPeriodEnd: boolean,
  paymentMethodId: string | null,
  periodEndMs: number | null,
): SubscriptionRow {
  return subscriptionRow({
    status,
    cancelAtPeriodEnd,
    paymentMethodId,
    currentPeriodEnd: periodEndMs === null ? null : new Date(periodEndMs),
  });
}

function gate(
  row: SubscriptionRow | null,
  entitled: boolean,
): AccountDeletionPhase {
  return accountDeletionPhase(row, entitled);
}

describe("account deletion phase", () => {
  it("blocks an entitled subscription with the date its access ends", () => {
    const row = subscriptionRow({ currentPeriodEnd: clock.plusDays(20) });
    const phase = gate(row, true);

    expect(phase.kind).toBe("blocked_entitled");

    if (phase.kind !== "blocked_entitled") return;

    expect(phase.message).toBe(
      "Доступ Про действует до " +
        formatRuDate(clock.plusDays(20)) +
        ". Отмените подписку или дождитесь её окончания, прежде чем удалять аккаунт.",
    );
  });

  it("blocks an entitled subscription without a known period end", () => {
    const phase = gate(subscriptionRow({ currentPeriodEnd: null }), true);

    expect(phase).toEqual({
      kind: "blocked_entitled",
      message:
        "У вас есть активная подписка Про. Отмените её перед удалением аккаунта.",
    });
  });

  const cleanupRows: Array<[string, SubscriptionRow]> = [
    ["an active row that no longer grants access", subscriptionRow()],
    ["a suspended row", subscriptionRow({ status: "suspended" })],
    [
      "a rebind-required row",
      subscriptionRow({ status: "rebind_required", paymentMethodId: null }),
    ],
    [
      "an already canceled row",
      subscriptionRow({ status: "canceled", canceledAt: clock.plusDays(-3) }),
    ],
  ];

  for (const [name, row] of cleanupRows) {
    it("asks for cleanup of " + name, () => {
      const phase = gate(row, false);

      expect(phase.kind).toBe("cleanup_required");

      if (phase.kind !== "cleanup_required") return;

      expect(phase.subscription.id).toBe(row.id);
    });
  }

  it("is deletable with no subscription at all", () => {
    expect(gate(null, false)).toEqual({ kind: "deletable" });
  });
});

describe("subscription stop invariants", () => {
  const stopEvents = [
    event.cancel,
    event.cancelNow,
    event.resume,
    event.removeMethod,
    event.periodEnded,
    event.windowEnded,
    event.cleanup,
  ];
  const statuses = [
    "incomplete",
    "active",
    "past_due",
    "suspended",
    "rebind_required",
    "canceled",
  ] as const;

  const rowArb = fc
    .tuple(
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
    )
    .map(([status, cancelAtPeriodEnd, paymentMethodId, periodEndMs]) =>
      randomRow(status, cancelAtPeriodEnd, paymentMethodId, periodEndMs),
    );

  it("gives every rejected transition a reason and no patch", () => {
    fc.assert(
      fc.property(rowArb, (row) => {
        const violations = stopEvents
          .map((stop) => transition(row, stop))
          .filter(
            (outcome) =>
              !outcome.applied &&
              (typeof outcome.reason !== "string" ||
                outcome.reason.length === 0 ||
                "next" in outcome),
          );

        expect(violations).toEqual([]);
      }),
    );
  });

  it("only ever applies a named phase with a patch", () => {
    fc.assert(
      fc.property(rowArb, (row) => {
        for (const stop of stopEvents) {
          const outcome = transition(row, stop);

          if (!outcome.applied) continue;

          expect(SUBSCRIPTION_PHASE_NAMES).toContain(outcome.next.phase);
          expect(typeof outcome.next.patch).toBe("object");
        }
      }),
    );
  });

  it("never revives a terminal subscription through a stop event", () => {
    const revivable = [
      "incomplete",
      "active",
      "active_cancelling",
      "past_due",
      "past_due_cancelling",
      "past_due_no_payment_method",
    ];
    const terminal = ["suspended", "rebind_required", "canceled"] as const;

    fc.assert(
      fc.property(
        fc.constantFrom(...terminal),
        fc.boolean(),
        fc.option(fc.constant("method-1"), { nil: null }),
        fc.option(
          fc.integer({
            min: clock.plusDays(-30).getTime(),
            max: clock.plusDays(30).getTime(),
          }),
          { nil: null },
        ),
        (status, cancelAtPeriodEnd, paymentMethodId, periodEndMs) => {
          const row = randomRow(
            status,
            cancelAtPeriodEnd,
            paymentMethodId,
            periodEndMs,
          );

          const revived = stopEvents
            .map((stop) => transition(row, stop))
            .filter(
              (outcome) =>
                outcome.applied && revivable.includes(outcome.next.phase),
            );

          expect(revived).toEqual([]);
        },
      ),
    );
  });
});
