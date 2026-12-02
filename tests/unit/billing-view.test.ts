import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  BILLING_VIEW_KINDS,
  billingView,
  billingViewGrantsAccess,
  cancellationNotice,
  type BillingView,
  type BillingViewActions,
  type BillingViewKind,
} from "../../app/lib/billing/billing-view.server";
import { describeDecline } from "../../app/lib/billing/dunning.server";
import {
  entitlementGrantsAccess,
  entitlementPhase,
  type EntitlementPolicy,
} from "../../app/lib/billing/entitlement.server";
import {
  subscriptionPhase,
  type BillingCardView,
  type BillingPageState,
  type SubscriptionPhaseRow,
} from "../../app/lib/billing/subscription.server";
import { fixedClock, testBillingConfig } from "../helpers/fixed-clock";

const clock = fixedClock();
const config = testBillingConfig();

const CARD: BillingCardView = {
  last4: "4242",
  brand: "Visa",
  expiryMonth: 12,
  expiryYear: 2030,
};

const PLAN = {
  id: "pro-monthly",
  name: "Pro",
  amountMinor: 49_000,
  currency: "RUB",
  interval: "month" as const,
  intervalMonths: 1,
  priceLabel: "490 ₽",
  intervalLabel: "month",
};

function state(overrides: Partial<BillingPageState> = {}): BillingPageState {
  return {
    plan: PLAN,
    phase: "active",
    status: "active",
    hasSavedPaymentMethod: true,
    amountMinor: 49_000,
    currency: "RUB",
    nextChargeAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    card: CARD,
    isTest: false,
    hasProAccess: true,
    failureReason: null,
    failureMessage: null,
    attemptCount: 0,
    maxAttempts: 4,
    nextRetryAt: null,
    accessEndsAt: null,
    payments: [],
    refunds: [],
    ...overrides,
  };
}

/** The phase a view kind renders from; a test-only row is stored active. */
function phaseFor(kind: BillingViewKind): BillingPageState["phase"] {
  return kind === "test_only" ? "active" : kind;
}

function statusFor(kind: BillingViewKind): BillingPageState["status"] {
  switch (kind) {
    case "free":
    case "incomplete":
    case "suspended":
    case "rebind_required":
    case "canceled":
    case "past_due":
      return kind;
    default:
      return "active";
  }
}

/** The alerts the page renders for a view, named as the page names them. */
function alertsOf(view: BillingView): string[] {
  const alerts: string[] = [];

  if (view.kind === "past_due") alerts.push("Платёж не прошёл");
  if (view.kind === "suspended") alerts.push("Подписка приостановлена");
  if (view.kind === "rebind_required")
    alerts.push("Добавить новый способ оплаты");
  if (view.kind === "test_only") alerts.push("Тестовая подписка");
  if (view.kind === "incomplete" || view.kind === "canceled") {
    alerts.push("Not currently active");
  }

  return alerts;
}

function freeState(
  overrides: Partial<BillingPageState> = {},
): BillingPageState {
  return state({
    plan: null,
    phase: "free",
    status: "free",
    hasSavedPaymentMethod: false,
    amountMinor: null,
    card: null,
    hasProAccess: false,
    ...overrides,
  });
}

describe("billing view", () => {
  it("renders a free user as the free view with the free card and checkout", () => {
    const result = billingView(freeState(), { allowTestPayments: false });

    expect(result.view).toEqual({ kind: "free" });
    expect(result.actions).toEqual({
      canCheckout: true,
      canCancelAtPeriodEnd: false,
      canCancelNow: false,
      canRemoveCard: false,
      canResume: false,
      showFreeCard: true,
    });
  });

  it("renders an active subscription with its next charge and card", () => {
    const nextChargeAt = "2026-02-15T12:00:00.000Z";
    const result = billingView(state({ nextChargeAt, hasProAccess: true }), {
      allowTestPayments: false,
    });

    expect(result.view).toEqual({
      kind: "active",
      badge: { color: "green", label: "Активна" },
      nextChargeAt,
      card: CARD,
    });
    expect(result.actions.canCheckout).toBe(false);
    expect(result.actions.canCancelNow).toBe(true);
    expect(result.actions.canRemoveCard).toBe(true);
    expect(result.actions.showFreeCard).toBe(false);
  });

  it("renders a cancelling subscription with the date its access ends", () => {
    const accessEndsAt = "2026-02-15T12:00:00.000Z";
    const view = billingView(
      state({
        phase: "active_cancelling",
        cancelAtPeriodEnd: true,
        accessEndsAt,
        nextChargeAt: null,
        hasProAccess: true,
      }),
      { allowTestPayments: false },
    ).view;

    expect(view).toEqual({
      kind: "active_cancelling",
      badge: { color: "green", label: "Активна" },
      accessEndsAt,
      card: CARD,
    });
  });

  it("keeps a cancelled subscription with no card in the cancelling view", () => {
    const result = billingView(
      state({
        phase: "active_cancelling",
        cancelAtPeriodEnd: true,
        hasProAccess: true,
        hasSavedPaymentMethod: false,
        card: null,
        accessEndsAt: "2026-02-15T12:00:00.000Z",
      }),
      { allowTestPayments: false },
    );

    expect(result.view.kind).toBe("active_cancelling");
    expect(result.view).toMatchObject({ card: null });
    expect(result.actions.canCancelNow).toBe(true);
    expect(result.actions.canRemoveCard).toBe(false);
    expect(result.actions.canResume).toBe(false);
  });

  const pastDueCases: Array<{
    name: string;
    phase: "past_due" | "past_due_cancelling" | "past_due_no_payment_method";
    cancelAtPeriodEnd: boolean;
    card: typeof CARD | null;
    cancelling: boolean;
  }> = [
    {
      name: "past due and retrying",
      phase: "past_due",
      cancelAtPeriodEnd: false,
      card: CARD,
      cancelling: false,
    },
    {
      name: "past due and cancelling",
      phase: "past_due_cancelling",
      cancelAtPeriodEnd: true,
      card: CARD,
      cancelling: true,
    },
    {
      name: "past due with no saved payment method",
      phase: "past_due_no_payment_method",
      cancelAtPeriodEnd: false,
      card: null,
      cancelling: false,
    },
  ];

  for (const entry of pastDueCases) {
    it("renders " + entry.name + " as one dunning view", () => {
      const accessEndsAt = "2026-01-20T12:00:00.000Z";
      const nextRetryAt = "2026-01-16T12:00:00.000Z";
      const result = billingView(
        state({
          phase: entry.phase,
          status: "past_due",
          hasProAccess: true,
          cancelAtPeriodEnd: entry.cancelAtPeriodEnd,
          card: entry.card,
          hasSavedPaymentMethod: entry.card !== null,
          failureMessage:
            "Платёж отклонён из-за недостатка средств. We will try again.",
          attemptCount: 1,
          maxAttempts: 4,
          nextRetryAt,
          accessEndsAt,
        }),
        { allowTestPayments: false },
      );

      expect(result.view).toEqual({
        kind: "past_due",
        badge: { color: "green", label: "Активна" },
        failureMessage:
          "Платёж отклонён из-за недостатка средств. We will try again.",
        attemptCount: 1,
        maxAttempts: 4,
        nextRetryAt,
        accessEndsAt,
        card: entry.card,
        cancelling: entry.cancelling,
      });
      expect(result.actions.canCheckout).toBe(true);
    });
  }

  it("renders a suspension with only the decline message", () => {
    const view = billingView(
      state({
        phase: "suspended",
        status: "suspended",
        hasProAccess: false,
        card: null,
        hasSavedPaymentMethod: false,
        failureMessage:
          "Платёж отклонён из-за недостатка средств. We will try again.",
        attemptCount: 4,
        nextRetryAt: null,
        accessEndsAt: null,
      }),
      { allowTestPayments: false },
    ).view;

    expect(view).toEqual({
      kind: "suspended",
      badge: { color: "yellow", label: "Приостановлена" },
      failureMessage:
        "Платёж отклонён из-за недостатка средств. We will try again.",
      card: null,
    });
    expect(view.kind === "suspended" && "attemptCount" in view).toBe(false);
  });

  it("renders a permanent decline as rebind required", () => {
    const view = billingView(
      state({
        phase: "rebind_required",
        status: "rebind_required",
        hasProAccess: false,
        card: null,
        hasSavedPaymentMethod: false,
        failureMessage:
          "Сохранённую карту больше нельзя списать. Добавьте новую карту, чтобы продолжить пользоваться Про.",
      }),
      { allowTestPayments: false },
    ).view;

    expect(view).toEqual({
      kind: "rebind_required",
      badge: { color: "yellow", label: "Нужна новая карта" },
      failureMessage:
        "Сохранённую карту больше нельзя списать. Добавьте новую карту, чтобы продолжить пользоваться Про.",
      card: null,
    });
  });

  it("owns the refund history in the canceled view", () => {
    const refunds = [
      {
        id: "refund-1",
        paymentId: "payment-1",
        status: "pending" as const,
        phase: "pending_unsent" as const,
        amountMinor: 49_000,
        currency: "RUB",
        createdAt: "2026-01-15T12:00:00.000Z",
      },
    ];
    const result = billingView(
      state({
        phase: "canceled",
        status: "canceled",
        hasProAccess: false,
        card: null,
        hasSavedPaymentMethod: false,
        cancelAtPeriodEnd: false,
        refunds,
      }),
      { allowTestPayments: false },
    );

    expect(result.view).toEqual({
      kind: "canceled",
      badge: { color: "yellow", label: "Отменена" },
      card: null,
      refunds,
      cancelling: false,
      accessEndsAt: null,
    });
    expect(result.actions.canCheckout).toBe(true);
    expect(result.actions.canCancelNow).toBe(false);
  });

  it("keeps the stored cancellation record on a settled row", () => {
    const periodEnd = "2026-01-10T12:00:00.000Z";
    const result = billingView(
      state({
        phase: "canceled",
        status: "canceled",
        hasProAccess: false,
        card: null,
        hasSavedPaymentMethod: false,
        cancelAtPeriodEnd: true,
        currentPeriodEnd: periodEnd,
        refunds: [],
      }),
      { allowTestPayments: false },
    );

    expect(result.view).toMatchObject({
      kind: "canceled",
      cancelling: true,
      accessEndsAt: periodEnd,
    });
  });

  it("renders a prepared checkout as incomplete rather than free or canceled", () => {
    const result = billingView(
      state({
        phase: "incomplete",
        status: "incomplete",
        hasProAccess: false,
        card: null,
        hasSavedPaymentMethod: false,
        nextChargeAt: null,
      }),
      { allowTestPayments: false },
    );

    expect(result.view).toEqual({
      kind: "incomplete",
      badge: { color: "yellow", label: "Ожидает оплаты" },
      card: null,
    });
    expect(result.actions.canCheckout).toBe(true);
    expect(result.actions.canCancelNow).toBe(false);
  });

  it("gives a test-only row precedence over every live-looking phase", () => {
    const result = billingView(
      state({
        phase: "past_due_cancelling",
        status: "past_due",
        isTest: true,
        hasProAccess: false,
        cancelAtPeriodEnd: true,
        failureMessage: "Платёж отклонён.",
        attemptCount: 1,
      }),
      { allowTestPayments: false },
    );

    expect(result.view).toEqual({
      kind: "test_only",
      badge: { color: "yellow", label: "Просрочена" },
      card: CARD,
    });
    expect(result.actions.canCheckout).toBe(true);
    expect(result.actions.canCancelNow).toBe(false);
    expect(result.actions.canRemoveCard).toBe(false);
    expect(result.actions.canResume).toBe(false);
  });

  it("renders a test row as active while the test switch is on", () => {
    const view = billingView(state({ isTest: true, hasProAccess: true }), {
      allowTestPayments: true,
    }).view;

    expect(view.kind).toBe("active");
    expect(view).toMatchObject({ badge: { color: "green", label: "Активна" } });
  });

  it("renders a live phase with no access left as canceled", () => {
    // A renewing row whose period ended and whose grace ran out, or a row with
    // no stored period end: the phase looks paid but Entitlement says no.
    const result = billingView(
      state({
        phase: "active",
        status: "active",
        hasProAccess: false,
        nextChargeAt: "2026-01-10T12:00:00.000Z",
      }),
      { allowTestPayments: false },
    );

    expect(result.view).toMatchObject({
      kind: "canceled",
      badge: { color: "yellow", label: "Активна" },
    });
  });

  const actionCases: Array<{
    name: string;
    state: Partial<BillingPageState>;
    actions: BillingViewActions;
  }> = [
    {
      name: "free",
      state: {
        plan: null,
        phase: "free",
        status: "free",
        hasProAccess: false,
        hasSavedPaymentMethod: false,
        card: null,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: false,
        canCancelNow: false,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: true,
      },
    },
    {
      name: "incomplete",
      state: {
        phase: "incomplete",
        status: "incomplete",
        hasProAccess: false,
        hasSavedPaymentMethod: false,
        card: null,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: false,
        canCancelNow: false,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "active",
      state: { phase: "active", hasProAccess: true },
      actions: {
        canCheckout: false,
        canCancelAtPeriodEnd: true,
        canCancelNow: true,
        canRemoveCard: true,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "active without a card",
      state: {
        phase: "active",
        hasProAccess: true,
        hasSavedPaymentMethod: false,
        card: null,
      },
      actions: {
        canCheckout: false,
        canCancelAtPeriodEnd: true,
        canCancelNow: true,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "active_cancelling",
      state: {
        phase: "active_cancelling",
        hasProAccess: true,
        cancelAtPeriodEnd: true,
      },
      actions: {
        canCheckout: false,
        canCancelAtPeriodEnd: false,
        canCancelNow: true,
        canRemoveCard: true,
        canResume: true,
        showFreeCard: false,
      },
    },
    {
      name: "active_cancelling without a card",
      state: {
        phase: "active_cancelling",
        hasProAccess: true,
        cancelAtPeriodEnd: true,
        hasSavedPaymentMethod: false,
        card: null,
      },
      actions: {
        canCheckout: false,
        canCancelAtPeriodEnd: false,
        canCancelNow: true,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "past_due",
      state: { phase: "past_due", status: "past_due", hasProAccess: true },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: true,
        canCancelNow: true,
        canRemoveCard: true,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "past_due_cancelling",
      state: {
        phase: "past_due_cancelling",
        status: "past_due",
        hasProAccess: true,
        cancelAtPeriodEnd: true,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: false,
        canCancelNow: true,
        canRemoveCard: true,
        canResume: true,
        showFreeCard: false,
      },
    },
    {
      name: "past_due_no_payment_method",
      state: {
        phase: "past_due_no_payment_method",
        status: "past_due",
        hasProAccess: true,
        hasSavedPaymentMethod: false,
        card: null,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: true,
        canCancelNow: true,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "suspended",
      state: {
        phase: "suspended",
        status: "suspended",
        hasProAccess: false,
        hasSavedPaymentMethod: false,
        card: null,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: false,
        canCancelNow: false,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "rebind_required",
      state: {
        phase: "rebind_required",
        status: "rebind_required",
        hasProAccess: false,
        hasSavedPaymentMethod: false,
        card: null,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: false,
        canCancelNow: false,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "canceled",
      state: {
        phase: "canceled",
        status: "canceled",
        hasProAccess: false,
        hasSavedPaymentMethod: false,
        card: null,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: false,
        canCancelNow: false,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "test_only",
      state: {
        phase: "active",
        isTest: true,
        hasProAccess: false,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: false,
        canCancelNow: false,
        canRemoveCard: false,
        canResume: false,
        showFreeCard: false,
      },
    },
    {
      name: "a live phase with no access left",
      state: {
        phase: "past_due",
        status: "past_due",
        hasProAccess: false,
      },
      actions: {
        canCheckout: true,
        canCancelAtPeriodEnd: true,
        canCancelNow: true,
        canRemoveCard: true,
        canResume: false,
        showFreeCard: false,
      },
    },
  ];

  for (const entry of actionCases) {
    it(
      "offers exactly the controls the " + entry.name + " phase allows",
      () => {
        const result = billingView(state(entry.state), {
          allowTestPayments: false,
        });

        expect(result.actions).toEqual(entry.actions);
      },
    );
  }

  it("never offers a control the phase would reject", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BILLING_VIEW_KINDS),
        fc.boolean(),
        fc.boolean(),
        (kind, hasCard, hasProAccess) => {
          const result = billingView(
            state({
              phase: phaseFor(kind),
              status: statusFor(kind),
              hasProAccess,
              hasSavedPaymentMethod: hasCard,
              card: hasCard ? CARD : null,
              cancelAtPeriodEnd: true,
            }),
            { allowTestPayments: false },
          );

          // A control is only ever offered together with the phase facts it
          // needs, expressed as one assertion each so no expect is conditional.
          expect(
            result.actions.canRemoveCard && !result.actions.canCancelNow,
          ).toBe(false);
          expect(result.actions.canResume && !result.actions.canCancelNow).toBe(
            false,
          );
          expect(result.actions.canResume && !hasCard).toBe(false);
          expect(
            result.actions.canResume && result.actions.canCancelAtPeriodEnd,
          ).toBe(false);
          expect(result.actions.canRemoveCard && !hasCard).toBe(false);
        },
      ),
    );
  });

  it("never renders two contradictory alerts", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BILLING_VIEW_KINDS),
        fc.constantFrom(
          "active",
          "past_due",
          "suspended",
          "rebind_required",
          "canceled",
          "incomplete",
        ),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (kind, status, isTest, hasProAccess, allowTestPayments) => {
          const view = billingView(
            state({
              phase: phaseFor(kind),
              status: kind === "free" ? "free" : status,
              isTest,
              hasProAccess,
              cancelAtPeriodEnd: true,
            }),
            { allowTestPayments },
          ).view;

          expect(alertsOf(view).length).toBeLessThanOrEqual(1);
        },
      ),
    );
  });

  it("only the dunning view owns the retry bookkeeping", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BILLING_VIEW_KINDS),
        fc.boolean(),
        (kind, hasProAccess) => {
          const view = billingView(
            state({
              phase: phaseFor(kind),
              status: statusFor(kind),
              hasProAccess,
              failureMessage: "Платёж отклонён.",
              attemptCount: 2,
            }),
            { allowTestPayments: false },
          ).view;

          expect(view.kind === "past_due" || !("attemptCount" in view)).toBe(
            true,
          );
          expect(view.kind === "past_due" || !("nextRetryAt" in view)).toBe(
            true,
          );
          expect(view.kind === "canceled" || !("refunds" in view)).toBe(true);
        },
      ),
    );
  });

  function stateFromPhase(
    row: SubscriptionPhaseRow,
    policy: EntitlementPolicy,
  ): BillingPageState {
    const phase = subscriptionPhase(row, {
      now: clock.now,
      dunningDays: policy.dunningDays,
    });
    const entitlement = entitlementPhase(row, clock.now, policy);

    return state({
      phase: phase.name,
      status: row.status,
      isTest: phase.isTest,
      hasProAccess: entitlementGrantsAccess(entitlement),
      hasSavedPaymentMethod: phase.hasSavedPaymentMethod,
      card: phase.hasSavedPaymentMethod ? CARD : null,
      cancelAtPeriodEnd: phase.cancelAtPeriodEnd,
      nextChargeAt:
        phase.name === "active" && row.currentPeriodEnd
          ? row.currentPeriodEnd.toISOString()
          : phase.name.startsWith("past_due") && phase.nextRetryAt
            ? phase.nextRetryAt.toISOString()
            : null,
      accessEndsAt: phase.accessEndsAt?.toISOString() ?? null,
      nextRetryAt: phase.nextRetryAt?.toISOString() ?? null,
      failureMessage: phase.failureReason
        ? describeDecline(phase.failureReason)
        : null,
      attemptCount: 1,
    });
  }

  it("agrees with Entitlement for every subscription phase", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          "incomplete",
          "active",
          "past_due",
          "suspended",
          "rebind_required",
          "canceled",
        ),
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
        fc.boolean(),
        (
          status,
          cancelAtPeriodEnd,
          paymentMethodId,
          endMs,
          retryMs,
          isTest,
          reason,
          allowTestPayments,
        ) => {
          const row: SubscriptionPhaseRow = {
            status,
            cancelAtPeriodEnd,
            paymentMethodId,
            currentPeriodEnd: endMs === null ? null : new Date(endMs),
            nextRetryAt: retryMs === null ? null : new Date(retryMs),
            isTest,
            lastFailureReason: reason,
          };
          const policy: EntitlementPolicy = {
            allowTestPayments,
            dunningDays: config.dunningDays,
            graceMs: config.graceMs,
          };
          const entitlement = entitlementPhase(row, clock.now, policy);
          const result = billingView(stateFromPhase(row, policy), {
            allowTestPayments,
          });

          expect(billingViewGrantsAccess(result.view)).toBe(
            entitlementGrantsAccess(entitlement),
          );
          expect(BILLING_VIEW_KINDS).toContain(result.view.kind);
        },
      ),
    );
  });

  it("agrees with Entitlement for a user with no subscription", () => {
    const result = billingView(freeState(), { allowTestPayments: false });

    expect(billingViewGrantsAccess(result.view)).toBe(false);
    expect(result.view.kind).toBe("free");
  });

  it("carries only the masked card summary, never a payment method id", () => {
    const result = billingView(state({ phase: "active", hasProAccess: true }), {
      allowTestPayments: false,
    });

    expect(result.view).not.toHaveProperty("paymentMethodId");
    expect(result.view).not.toHaveProperty("card.id");

    const card = result.view.kind === "active" ? result.view.card : null;

    // Exactly the masked summary the page state carries: an identifier, a
    // full number or an extra field would fail this equality.
    expect(card).toEqual(CARD);

    // Loader data must survive the route serialisation unchanged.
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
});

function noticeOf(page: BillingPageState) {
  const { view } = billingView(page, { allowTestPayments: false });

  return cancellationNotice(view);
}

describe("cancellation notice", () => {
  const periodEnd = "2026-06-01T00:00:00.000Z";
  const printed = "01.06.2026";

  it("prints no notice for a view that never owns one", () => {
    const pages: BillingPageState[] = [
      freeState(),
      state({ phase: "incomplete", status: "incomplete" }),
      state({ phase: "active" }),
      state({ phase: "suspended", status: "suspended", hasProAccess: false }),
      state({
        phase: "rebind_required",
        status: "rebind_required",
        hasProAccess: false,
      }),
      state({ phase: "active", isTest: true }),
    ];

    for (const page of pages) {
      expect(noticeOf(page)).toEqual({ cancelling: false, accessEnd: null });
    }
  });

  it("prints the period end for an active cancelling view", () => {
    expect(
      noticeOf(
        state({
          phase: "active_cancelling",
          cancelAtPeriodEnd: true,
          accessEndsAt: periodEnd,
        }),
      ),
    ).toEqual({ cancelling: true, accessEnd: printed });
  });

  it("only notices a past-due view that is cancelling", () => {
    const pastDue = {
      phase: "past_due" as const,
      status: "past_due" as const,
      hasProAccess: true,
      accessEndsAt: periodEnd,
    };

    expect(noticeOf(state({ ...pastDue, cancelAtPeriodEnd: true }))).toEqual({
      cancelling: true,
      accessEnd: printed,
    });
    expect(noticeOf(state({ ...pastDue, cancelAtPeriodEnd: false }))).toEqual({
      cancelling: false,
      accessEnd: printed,
    });
  });

  it("reads the stored cancellation flag of a canceled view", () => {
    const canceled = {
      phase: "canceled" as const,
      status: "canceled" as const,
      hasProAccess: false,
      currentPeriodEnd: periodEnd,
    };

    expect(noticeOf(state({ ...canceled, cancelAtPeriodEnd: true }))).toEqual({
      cancelling: true,
      accessEnd: printed,
    });
    expect(noticeOf(state({ ...canceled, cancelAtPeriodEnd: false }))).toEqual({
      cancelling: false,
      accessEnd: null,
    });
  });
});
