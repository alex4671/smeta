import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  classifyDecline,
  decideDunning,
  type DunningDecision,
} from "../../app/lib/billing/dunning.server";
import {
  entitlementGrantsAccess,
  entitlementPhase,
  subscriptionGrantsAccess,
  type EntitlementPhase,
  type EntitlementPolicy,
} from "../../app/lib/billing/entitlement.server";
import {
  SUBSCRIPTION_PHASE_NAMES,
  accountDeletionPhase,
  settlementDecision,
  subscriptionPhase,
  type SubscriptionPhaseName,
  type SubscriptionRow,
  type SubscriptionStatus,
} from "../../app/lib/billing/subscription.server";
import { formatRuDate } from "../../app/lib/utils/dates";
import { fixedClock, testBillingConfig } from "../helpers/fixed-clock";

const clock = fixedClock();
const config = testBillingConfig();
const DAY_MS = 24 * 60 * 60 * 1000;

const entitlementPolicy: EntitlementPolicy = {
  allowTestPayments: false,
  dunningDays: config.dunningDays,
  graceMs: config.graceMs,
};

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
    currentPeriodEnd: clock.plusDays(10),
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

type SettlementRow = Parameters<typeof settlementDecision>[0];

function settlementRow(overrides: Partial<SettlementRow> = {}): SettlementRow {
  return {
    id: "subscription-1",
    status: "active",
    cancelAtPeriodEnd: false,
    currentPeriodEnd: clock.plusDays(10),
    ...overrides,
  };
}

type EntitlementRow = Parameters<typeof entitlementPhase>[0];

function entitlementRow(
  overrides: Partial<NonNullable<EntitlementRow>> = {},
): NonNullable<EntitlementRow> {
  return {
    status: "active",
    isTest: false,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: clock.plusDays(10),
    ...overrides,
  };
}

type DunningInput = Parameters<typeof decideDunning>[0];

function dunning(overrides: Partial<DunningInput> = {}): DunningDecision {
  return decideDunning({
    phase: subscriptionPhase(subscriptionRow(), {
      now: clock.now,
      dunningDays: config.dunningDays,
    }),
    retryCount: 0,
    currentPeriodEnd: clock.plusDays(-1),
    reason: "insufficient_funds",
    now: clock.now,
    retryDelaysHours: [24, 48, 72],
    dunningDays: config.dunningDays,
    ...overrides,
  });
}

function phaseFor(
  status: SubscriptionStatus,
  overrides: Partial<SubscriptionRow> = {},
) {
  return subscriptionPhase(subscriptionRow({ status, ...overrides }), {
    now: clock.now,
    dunningDays: config.dunningDays,
  });
}

describe("settlement decision", () => {
  const cases: Array<{
    name: string;
    row: SettlementRow;
    kind: "settle_cancelled" | "settle_suspended" | "none";
  }> = [
    {
      name: "cancelling active at the exact period end",
      row: settlementRow({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: clock.now,
      }),
      kind: "settle_cancelled",
    },
    {
      name: "cancelling active after the period end",
      row: settlementRow({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: clock.plusDays(-1),
      }),
      kind: "settle_cancelled",
    },
    {
      name: "cancelling active one millisecond before the period end",
      row: settlementRow({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: clock.plusMs(1),
      }),
      kind: "none",
    },
    {
      name: "an active row that is not cancelling",
      row: settlementRow({
        currentPeriodEnd: clock.plusDays(-1),
      }),
      kind: "none",
    },
    {
      name: "a cancelling row without a period end",
      row: settlementRow({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: null,
      }),
      kind: "none",
    },
    {
      name: "past due at the exact dunning window end",
      row: settlementRow({
        status: "past_due",
        currentPeriodEnd: clock.plusDays(-config.dunningDays),
      }),
      kind: "settle_suspended",
    },
    {
      name: "past due one millisecond inside the dunning window",
      row: settlementRow({
        status: "past_due",
        currentPeriodEnd: clock.plusMs(-config.dunningDays * DAY_MS + 1),
      }),
      kind: "none",
    },
    {
      name: "past due after the dunning window",
      row: settlementRow({
        status: "past_due",
        currentPeriodEnd: clock.plusMs(-config.dunningDays * DAY_MS - 1),
      }),
      kind: "settle_suspended",
    },
    {
      name: "past due without a period end",
      row: settlementRow({
        status: "past_due",
        currentPeriodEnd: null,
      }),
      kind: "none",
    },
    {
      name: "a suspended row",
      row: settlementRow({
        status: "suspended",
        currentPeriodEnd: clock.plusDays(-30),
      }),
      kind: "none",
    },
    {
      name: "a rebind-required row",
      row: settlementRow({
        status: "rebind_required",
        currentPeriodEnd: clock.plusDays(-30),
      }),
      kind: "none",
    },
    {
      name: "a canceled row",
      row: settlementRow({
        status: "canceled",
        currentPeriodEnd: clock.plusDays(-30),
      }),
      kind: "none",
    },
  ];

  for (const entry of cases) {
    it("names " + entry.name, () => {
      const decision = settlementDecision(
        entry.row,
        clock.now,
        config.dunningDays,
      );

      expect(decision).toEqual(
        entry.kind === "none"
          ? { kind: "none" }
          : { kind: entry.kind, subscriptionId: entry.row.id },
      );
    });
  }

  it("never suspends a row the dunning window still covers", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 30 * DAY_MS }),
        fc.constantFrom<SubscriptionStatus>("active", "past_due"),
        fc.boolean(),
        (endOffsetMs, status, cancelAtPeriodEnd) => {
          const end = new Date(clock.now.getTime() - endOffsetMs);
          const decision = settlementDecision(
            settlementRow({
              status,
              cancelAtPeriodEnd,
              currentPeriodEnd: end,
            }),
            clock.now,
            config.dunningDays,
          );

          const valid =
            decision.kind === "settle_suspended"
              ? status === "past_due" &&
                end.getTime() + config.dunningDays * DAY_MS <=
                  clock.now.getTime()
              : decision.kind === "settle_cancelled"
                ? status === "active" &&
                  cancelAtPeriodEnd &&
                  end.getTime() <= clock.now.getTime()
                : true;

          expect(valid).toBe(true);
        },
      ),
    );
  });
});

describe("entitlement phase", () => {
  const cases: Array<{
    name: string;
    row: EntitlementRow;
    policy?: Partial<EntitlementPolicy>;
    kind: EntitlementPhase["kind"];
    grants: boolean;
    endsAt: Date | null;
  }> = [
    {
      name: "no subscription",
      row: null,
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "an active period still running",
      row: entitlementRow(),
      kind: "active",
      grants: true,
      endsAt: clock.plusDays(10),
    },
    {
      name: "an active period at the exact end keeps the grace",
      row: entitlementRow({ currentPeriodEnd: clock.now }),
      kind: "grace",
      grants: true,
      endsAt: clock.plusMs(config.graceMs),
    },
    {
      name: "an active period inside the grace",
      row: entitlementRow({ currentPeriodEnd: clock.plusMs(-60_000) }),
      kind: "grace",
      grants: true,
      endsAt: clock.plusMs(-60_000 + config.graceMs),
    },
    {
      name: "an active period at the exact grace end",
      row: entitlementRow({
        currentPeriodEnd: clock.plusMs(-config.graceMs),
      }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "an active period after the grace",
      row: entitlementRow({ currentPeriodEnd: clock.plusDays(-1) }),
      policy: { graceMs: 0 },
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "an active period with a zero grace at the exact end",
      row: entitlementRow({ currentPeriodEnd: clock.now }),
      policy: { graceMs: 0 },
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "a cancelling period still running",
      row: entitlementRow({ cancelAtPeriodEnd: true }),
      kind: "active",
      grants: true,
      endsAt: clock.plusDays(10),
    },
    {
      name: "a cancelling period at the exact end gets no grace",
      row: entitlementRow({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: clock.now,
      }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "a cancelling period after the end",
      row: entitlementRow({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: clock.plusDays(-1),
      }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "past due inside the dunning window",
      row: entitlementRow({
        status: "past_due",
        currentPeriodEnd: clock.plusDays(-2),
      }),
      kind: "dunning",
      grants: true,
      endsAt: clock.plusMs(-2 * DAY_MS + config.dunningDays * DAY_MS),
    },
    {
      name: "past due at the exact dunning window end",
      row: entitlementRow({
        status: "past_due",
        currentPeriodEnd: clock.plusDays(-config.dunningDays),
      }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "past due after the dunning window",
      row: entitlementRow({
        status: "past_due",
        currentPeriodEnd: clock.plusDays(-config.dunningDays - 1),
      }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "a suspended row with a period that looks live",
      row: entitlementRow({
        status: "suspended",
        currentPeriodEnd: clock.plusDays(10),
      }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "a rebind-required row",
      row: entitlementRow({ status: "rebind_required" }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "a canceled row",
      row: entitlementRow({ status: "canceled" }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "an incomplete row",
      row: entitlementRow({ status: "incomplete", currentPeriodEnd: null }),
      kind: "denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "a test-mode period while the switch is off",
      row: entitlementRow({ isTest: true }),
      kind: "test_denied",
      grants: false,
      endsAt: clock.plusDays(10),
    },
    {
      name: "a test-mode period without a period end",
      row: entitlementRow({ isTest: true, currentPeriodEnd: null }),
      kind: "test_denied",
      grants: false,
      endsAt: null,
    },
    {
      name: "a test-mode period while the switch is on",
      row: entitlementRow({ isTest: true }),
      policy: { allowTestPayments: true },
      kind: "active",
      grants: true,
      endsAt: clock.plusDays(10),
    },
  ];

  for (const entry of cases) {
    it("names " + entry.name, () => {
      const policy = { ...entitlementPolicy, ...entry.policy };
      const phase = entitlementPhase(entry.row, clock.now, policy);

      expect(phase.kind).toBe(entry.kind);
      expect(entitlementGrantsAccess(phase)).toBe(entry.grants);
      expect(phase.endsAt?.toISOString() ?? null).toBe(
        entry.endsAt?.toISOString() ?? null,
      );
    });
  }

  it("agrees with the legacy boolean rule for every row", () => {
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
        fc.boolean(),
        fc.boolean(),
        fc.option(
          fc.integer({
            min: clock.plusDays(-30).getTime(),
            max: clock.plusDays(30).getTime(),
          }),
          { nil: null },
        ),
        fc.integer({ min: 0, max: 60 * 60 * 1000 }),
        fc.boolean(),
        (
          status,
          isTest,
          cancelAtPeriodEnd,
          allowTestPayments,
          endMs,
          graceMs,
          dunningWindowIsSeven,
        ) => {
          const row = {
            status,
            isTest,
            cancelAtPeriodEnd,
            currentPeriodEnd: endMs === null ? null : new Date(endMs),
          };
          const policy: EntitlementPolicy = {
            allowTestPayments,
            dunningDays: dunningWindowIsSeven ? 7 : 0,
            graceMs,
          };
          const phase = entitlementPhase(row, clock.now, policy);

          expect(entitlementGrantsAccess(phase)).toBe(
            subscriptionGrantsAccess(row, clock.now, policy),
          );
        },
      ),
    );
  });
});

describe("page and gate agreement", () => {
  const phaseRows: Record<SubscriptionPhaseName, Partial<SubscriptionRow>> = {
    incomplete: {
      status: "incomplete",
      paymentMethodId: null,
      currentPeriodEnd: null,
    },
    active: {},
    active_cancelling: { cancelAtPeriodEnd: true },
    past_due: {
      status: "past_due",
      currentPeriodEnd: clock.plusDays(-1),
      nextRetryAt: clock.plusDays(1),
    },
    past_due_cancelling: {
      status: "past_due",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: clock.plusDays(-1),
    },
    past_due_no_payment_method: {
      status: "past_due",
      paymentMethodId: null,
      currentPeriodEnd: clock.plusDays(-1),
    },
    suspended: { status: "suspended", currentPeriodEnd: clock.plusDays(-8) },
    rebind_required: {
      status: "rebind_required",
      paymentMethodId: null,
      currentPeriodEnd: clock.plusDays(-1),
    },
    canceled: { status: "canceled" },
  };

  const grants: Record<SubscriptionPhaseName, boolean> = {
    incomplete: false,
    active: true,
    active_cancelling: true,
    past_due: true,
    past_due_cancelling: true,
    past_due_no_payment_method: true,
    suspended: false,
    rebind_required: false,
    canceled: false,
  };

  it("covers every Subscription phase exactly once", () => {
    expect(new Set(Object.keys(phaseRows))).toEqual(
      new Set(SUBSCRIPTION_PHASE_NAMES),
    );
  });

  for (const name of SUBSCRIPTION_PHASE_NAMES) {
    it("agrees on access for " + name, () => {
      const row = subscriptionRow(phaseRows[name]);

      expect(
        subscriptionPhase(row, {
          now: clock.now,
          dunningDays: config.dunningDays,
        }).name,
      ).toBe(name);

      for (const allowTestPayments of [false, true]) {
        for (const isTest of [false, true]) {
          const entitlementRowValue = {
            status: row.status,
            isTest,
            cancelAtPeriodEnd: row.cancelAtPeriodEnd,
            currentPeriodEnd: row.currentPeriodEnd,
          };
          const policy = { ...entitlementPolicy, allowTestPayments };
          const phase = entitlementPhase(
            entitlementRowValue,
            clock.now,
            policy,
          );

          expect(entitlementGrantsAccess(phase)).toBe(
            grants[name] && (!isTest || allowTestPayments),
          );
          expect(
            subscriptionGrantsAccess(entitlementRowValue, clock.now, policy),
          ).toBe(entitlementGrantsAccess(phase));
        }
      }
    });
  }
});

describe("dunning decision", () => {
  const permanent = [
    "card_expired",
    "expired_card",
    "permission_revoked",
    "revoked_permission",
    "payment_method_restricted",
    "restricted_method",
    "method_restricted",
    "fraud_suspected",
    "invalid_card",
    "card_invalid",
    "unsupported_card",
    "card_not_supported",
    "country_not_supported",
    "unsupported_country",
    "merchant_canceled",
    "merchant_cancelled",
    "canceled_by_merchant",
    "cancelled_by_merchant",
  ];

  const retryable = [
    "insufficient_funds",
    "issuer_unavailable",
    "call_issuer",
    "timeout",
    "gateway_timeout",
    "network",
    "network_error",
    "gateway_network",
    "provider_unavailable",
    "service_unavailable",
    "3d_secure_failed",
    "3ds_failed",
    "three_d_secure_failed",
  ];

  it("schedules the first retry on the ladder", () => {
    expect(dunning()).toEqual({
      kind: "past_due",
      retryCount: 1,
      nextRetryAt: clock.plusHours(24),
      classification: "retryable",
    });
  });

  it("walks each rung of the ladder", () => {
    expect(dunning({ retryCount: 1 })).toEqual({
      kind: "past_due",
      retryCount: 2,
      nextRetryAt: clock.plusHours(48),
      classification: "retryable",
    });
    expect(dunning({ retryCount: 2 })).toEqual({
      kind: "past_due",
      retryCount: 3,
      nextRetryAt: clock.plusHours(72),
      classification: "retryable",
    });
  });

  it("suspends once the ladder is exhausted", () => {
    expect(dunning({ retryCount: 3 })).toEqual({
      kind: "suspended",
      retryCount: 4,
      classification: "retryable",
    });
  });

  it("does not schedule a retry at the exact window end", () => {
    const decision = dunning({
      currentPeriodEnd: clock.plusMs(-6 * DAY_MS),
    });

    expect(decision).toEqual({
      kind: "suspended",
      retryCount: 1,
      classification: "retryable",
    });
  });

  it("schedules a retry one millisecond before the window end", () => {
    const decision = dunning({
      currentPeriodEnd: clock.plusMs(-6 * DAY_MS + 1),
    });

    expect(decision).toEqual({
      kind: "past_due",
      retryCount: 1,
      nextRetryAt: clock.plusHours(24),
      classification: "retryable",
    });
  });

  it("suspends a retry one millisecond past the window end", () => {
    const decision = dunning({
      currentPeriodEnd: clock.plusMs(-6 * DAY_MS - 1),
    });

    expect(decision.kind).toBe("suspended");
  });

  it("still schedules when the period end is unknown", () => {
    expect(dunning({ currentPeriodEnd: null })).toEqual({
      kind: "past_due",
      retryCount: 1,
      nextRetryAt: clock.plusHours(24),
      classification: "retryable",
    });
  });

  it.each(permanent)("classifies %s as permanent", (reason) => {
    expect(classifyDecline(reason)).toBe("permanent");
    expect(dunning({ reason, currentPeriodEnd: null })).toEqual({
      kind: "rebind_required",
      retryCount: 1,
      classification: "permanent",
    });
  });

  it.each(retryable)("keeps %s retryable", (reason) => {
    expect(classifyDecline(reason)).toBe("retryable");
    expect(dunning({ reason, currentPeriodEnd: null })).toMatchObject({
      kind: "past_due",
      retryCount: 1,
      classification: "retryable",
    });
  });

  it("normalises the stored reason before classifying it", () => {
    expect(dunning({ reason: "  CARD-EXPIRED  " }).kind).toBe(
      "rebind_required",
    );
    expect(dunning({ reason: "gateway:card_expired" }).kind).toBe(
      "rebind_required",
    );
    expect(dunning({ reason: "GATEWAY:Network-Error" }).kind).toBe("past_due");
  });

  it("keeps an unknown, empty or missing reason retryable", () => {
    for (const reason of ["mystery_decline", "", null]) {
      expect(dunning({ reason }).kind).toBe("past_due");
    }
  });

  it("skips when the subscription row is gone", () => {
    expect(dunning({ phase: null })).toEqual({
      kind: "skip",
      reason: "missing_subscription",
    });
  });

  it.each<SubscriptionStatus>([
    "incomplete",
    "suspended",
    "rebind_required",
    "canceled",
  ])("skips a %s row whose status already changed", (status) => {
    expect(dunning({ phase: phaseFor(status) })).toEqual({
      kind: "skip",
      reason: "status_changed",
    });
  });

  it("never schedules a retry at or after the dunning window end", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: -30, max: 30 }),
        fc.integer({ min: 0, max: 72 }),
        (retryCount, endOffsetDays, reasonPick) => {
          const reason = retryable[reasonPick % retryable.length]!;
          const currentPeriodEnd = clock.plusDays(endOffsetDays);
          const decision = dunning({
            retryCount,
            reason,
            currentPeriodEnd,
          });

          if (decision.kind !== "past_due") return;

          const windowEndsAt =
            currentPeriodEnd.getTime() + config.dunningDays * DAY_MS;

          expect(decision.nextRetryAt.getTime()).toBeLessThan(windowEndsAt);
        },
      ),
    );
  });

  it("never invents a state outside the decision union", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<SubscriptionStatus>(
          "incomplete",
          "active",
          "past_due",
          "suspended",
          "rebind_required",
          "canceled",
        ),
        fc.integer({ min: 0, max: 5 }),
        fc.option(fc.string(), { nil: null }),
        (status, retryCount, reason) => {
          const decision = dunning({
            phase: phaseFor(status),
            retryCount,
            reason,
          });

          expect([
            "past_due",
            "suspended",
            "rebind_required",
            "skip",
          ]).toContain(decision.kind);
        },
      ),
    );
  });
});

describe("account deletion gate", () => {
  const entitledPhases: EntitlementPhase[] = [
    { kind: "active", endsAt: clock.plusDays(10) },
    { kind: "grace", endsAt: clock.plusMs(config.graceMs) },
    { kind: "dunning", endsAt: clock.plusDays(5) },
  ];

  for (const phase of entitledPhases) {
    it("blocks an entitled " + phase.kind + " subscription", () => {
      const row = subscriptionRow({ currentPeriodEnd: clock.plusDays(20) });

      expect(accountDeletionPhase(row, phase)).toEqual({
        kind: "blocked_entitled",
        message:
          "Доступ Про действует до " +
          formatRuDate(clock.plusDays(20)) +
          ". Отмените подписку или дождитесь её окончания, прежде чем удалять аккаунт.",
      });
    });
  }

  it("blocks an entitled subscription with no known period end", () => {
    expect(
      accountDeletionPhase(subscriptionRow({ currentPeriodEnd: null }), {
        kind: "active",
        endsAt: clock.plusDays(10),
      }),
    ).toEqual({
      kind: "blocked_entitled",
      message:
        "У вас есть активная подписка Про. Отмените её перед удалением аккаунта.",
    });
  });

  it("does not count a test-denied subscription as entitled", () => {
    expect(
      accountDeletionPhase(subscriptionRow({ isTest: true }), {
        kind: "test_denied",
        endsAt: clock.plusDays(10),
      }),
    ).toMatchObject({ kind: "cleanup_required" });
  });

  it("asks for cleanup when access is denied", () => {
    expect(
      accountDeletionPhase(subscriptionRow(), {
        kind: "denied",
        endsAt: null,
      }),
    ).toMatchObject({ kind: "cleanup_required" });
  });

  it("allows deletion when there is no subscription at all", () => {
    expect(
      accountDeletionPhase(null, { kind: "denied", endsAt: null }),
    ).toEqual({ kind: "deletable" });
  });
});
