import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  CHECKOUT_RETURN_STATES,
  checkoutReturnView,
  type CheckoutReturnDecision,
  type CheckoutReturnView,
} from "../../app/lib/billing/checkout-return-view.server";

const PENDING_BEFORE_FETCH =
  "Ждём подтверждения платежа от провайдера. Обновите страницу через минуту.";
const PENDING_AT_PROVIDER =
  "Платёж всё ещё в ожидании. Обновите страницу через минуту; она обновится, как только провайдер подтвердит платёж.";
const ACTIVE =
  "Про активирован. Способ оплаты будет списываться автоматически в начале каждого нового периода.";
const CARD_NOT_SAVED =
  "Платёж прошёл, но карту не удалось сохранить для автоматического продления, поэтому подписка не активирована. Обратитесь в поддержку, и мы поможем.";
const TEST_MODE =
  "Это был тестовый платёж. Реальные деньги не списывались, доступ Про не активирован.";
const STALE =
  "Платёж относится к периоду, который уже прошёл, поэтому подписка не была продлена. Если кажется, что деньги списали дважды, обратитесь в поддержку.";
const FAILED_CANCELED = "Платёж отменён. Деньги не будут списаны.";
const FAILED_SUPERSEDED =
  "Этот платёж относился к заменённому оформлению, поэтому доступ по нему не предоставлен. Если деньги списались, обратитесь в поддержку.";
const FAILED_GENERIC =
  "Платёж не завершён. Деньги не будут списаны; можно попробовать снова.";

const payment = { id: "payment-1", providerPaymentId: "provider-1" };

function show(decision: CheckoutReturnDecision): CheckoutReturnView {
  if (decision.kind !== "view") throw new Error("expected a view");

  return decision.view;
}

function activation(
  overrides: Record<string, unknown> = {},
): Parameters<typeof checkoutReturnView>[0]["activation"] {
  return {
    status: "failed",
    paymentId: "payment-1",
    reason: "not_paid",
    ...overrides,
  } as Parameters<typeof checkoutReturnView>[0]["activation"];
}

function decide(
  overrides: Partial<Parameters<typeof checkoutReturnView>[0]> = {},
): CheckoutReturnDecision {
  return checkoutReturnView({
    payment,
    providerReachable: true,
    activation: null,
    amountLabel: "490 ₽",
    ...overrides,
  });
}

describe("checkout return view", () => {
  it("waits before the provider has been asked", () => {
    const decision = checkoutReturnView({
      payment: { id: "payment-1", providerPaymentId: null },
      providerReachable: true,
      activation: null,
      amountLabel: "490 ₽",
    });

    expect(decision).toEqual({
      kind: "view",
      view: {
        state: "pending",
        paymentId: "payment-1",
        amountLabel: "490 ₽",
        nextChargeAt: null,
        cardLast4: null,
        message: PENDING_BEFORE_FETCH,
      },
    });
  });

  it("keeps the waiting view for a terminal row without a provider identifier", () => {
    // A locally failed attempt cannot be confirmed by the provider, so it is
    // not rendered as a provider result.
    expect(
      show(
        checkoutReturnView({
          payment: { id: "payment-1", providerPaymentId: null },
          providerReachable: true,
          activation: activation({ status: "failed", reason: "not_paid" }),
          amountLabel: "490 ₽",
        }),
      ).message,
    ).toBe(PENDING_BEFORE_FETCH);
  });

  it("shows the activated subscription with its next charge and card", () => {
    const nextChargeAt = new Date("2026-02-15T12:00:00.000Z");

    const decision = checkoutReturnView({
      payment,
      providerReachable: true,
      activation: {
        status: "active",
        paymentId: "payment-1",
        subscriptionId: "subscription-1",
        nextChargeAt,
      },
      providerCardLast4: "4242",
      amountLabel: "490 ₽",
    });

    expect(decision).toEqual({
      kind: "view",
      view: {
        state: "active",
        paymentId: "payment-1",
        amountLabel: "490 ₽",
        nextChargeAt: nextChargeAt.toISOString(),
        cardLast4: "4242",
        message: ACTIVE,
      },
    });
  });

  it("shows an active subscription without a next charge when the clock has none", () => {
    const view = show(
      checkoutReturnView({
        payment,
        providerReachable: true,
        activation: {
          status: "active",
          paymentId: "payment-1",
          subscriptionId: "subscription-1",
          nextChargeAt: null,
        },
        amountLabel: "490 ₽",
      }),
    );

    expect(view.state).toBe("active");
    expect(view.nextChargeAt).toBeNull();
    expect(view.cardLast4).toBeNull();
  });

  const activationCases: Array<{
    name: string;
    activation: ReturnType<typeof activation>;
    state: string;
    message: string;
  }> = [
    {
      name: "the provider still holds the payment",
      activation: activation({ status: "pending" }),
      state: "pending",
      message: PENDING_AT_PROVIDER,
    },
    {
      name: "the payment succeeded without a stored card",
      activation: activation({ status: "card_not_saved" }),
      state: "card_not_saved",
      message: CARD_NOT_SAVED,
    },
    {
      name: "a test payment",
      activation: activation({ status: "test_payment" }),
      state: "test_mode",
      message: TEST_MODE,
    },
    {
      name: "a payment settled for a period that has passed",
      activation: activation({ status: "stale" }),
      state: "failed",
      message: STALE,
    },
    {
      name: "a payment the provider cancelled",
      activation: activation({ status: "failed", reason: "canceled" }),
      state: "failed",
      message: FAILED_CANCELED,
    },
    {
      name: "a payment from a replaced checkout",
      activation: activation({ status: "failed", reason: "superseded" }),
      state: "failed",
      message: FAILED_SUPERSEDED,
    },
    {
      name: "a payment that simply did not complete",
      activation: activation({ status: "failed", reason: "not_paid" }),
      state: "failed",
      message: FAILED_GENERIC,
    },
    {
      name: "a payment declined by the provider",
      activation: activation({
        status: "failed",
        reason: "insufficient_funds",
      }),
      state: "failed",
      message: FAILED_GENERIC,
    },
  ];

  for (const entry of activationCases) {
    it("renders " + entry.name, () => {
      const view = show(decide({ activation: entry.activation }));

      expect(view.state).toBe(entry.state);
      expect(view.message).toBe(entry.message);
      expect(view.nextChargeAt).toBeNull();
      expect(view.cardLast4).toBeNull();
    });
  }

  it("tells the payer a replaced checkout is refunded instead of sending them to support", () => {
    const view = show(
      decide({
        activation: activation({ status: "failed", reason: "superseded" }),
        refund: { status: "succeeded", amountLabel: "990 ₽" },
      }),
    );

    expect(view.state).toBe("failed");
    expect(view.message).toContain("заменённому оформлению");
    expect(view.message).toContain("990 ₽");
    expect(view.message).toContain("возвращена");
    expect(view.message).not.toContain("обратитесь в поддержку");
  });

  it("keeps the card on a payment the provider still holds", () => {
    const view = show(
      decide({
        activation: activation({ status: "pending" }),
        providerCardLast4: "4242",
      }),
    );

    expect(view.state).toBe("pending");
    expect(view.cardLast4).toBe("4242");
  });

  it("reports the activation row that vanished as not found", () => {
    expect(decide({ activation: activation({ status: "not_found" }) })).toEqual(
      { kind: "not_found" },
    );
  });

  it("treats an unreachable provider as its own transient view", () => {
    const view = show(
      decide({
        providerReachable: false,
        providerErrorKind: "timeout",
        activation: null,
      }),
    );

    expect(view.state).toBe("unreachable");
    expect(view.message).toBe(
      "Не удалось связаться с платёжным провайдером, чтобы подтвердить платёж (timeout). Обновите страницу через минуту; ничего не потеряно.",
    );
    expect(view.nextChargeAt).toBeNull();
    expect(view.cardLast4).toBeNull();
  });

  const errorKinds = [
    "timeout",
    "network",
    "rejected",
    "server",
    "unknown",
  ] as const;

  for (const kind of errorKinds) {
    it("names a " + kind + " provider error", () => {
      const view = show(
        decide({ providerReachable: false, providerErrorKind: kind }),
      );

      expect(view.state).toBe("unreachable");
      expect(view.message).toContain("(" + kind + ")");
    });
  }

  it("unreachable wins over an activation outcome it never produced", () => {
    // The loader cannot have an outcome when the fetch threw; if a caller
    // passes both, the missing reachability is the fact that matters.
    const view = show(
      decide({
        providerReachable: false,
        providerErrorKind: "network",
        activation: activation({ status: "active" }),
      }),
    );

    expect(view.state).toBe("unreachable");
  });

  it("waits when a reachable provider produced no outcome", () => {
    const view = show(decide({ activation: null }));

    expect(view.state).toBe("pending");
    expect(view.message).toBe(PENDING_BEFORE_FETCH);
  });

  it("carries the payment identifier and the formatted amount in every view", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CHECKOUT_RETURN_STATES),
        fc.constantFrom(
          "not_paid",
          "canceled",
          "superseded",
          "insufficient_funds",
        ),
        fc.constantFrom(...errorKinds),
        fc.boolean(),
        (state, reason, kind, reachable) => {
          const activationByState: Record<
            string,
            ReturnType<typeof activation>
          > = {
            active: activation({
              status: "active",
              nextChargeAt: null,
            }),
            pending: activation({ status: "pending" }),
            card_not_saved: activation({ status: "card_not_saved" }),
            test_mode: activation({ status: "test_payment" }),
            failed: activation({ status: "failed", reason }),
            unreachable: activation({ status: "failed", reason }),
          };

          const view = show(
            decide({
              providerReachable: reachable,
              providerErrorKind: kind,
              activation: activationByState[state],
            }),
          );

          expect(CHECKOUT_RETURN_STATES).toContain(view.state);
          expect(view.paymentId).toBe("payment-1");
          expect(view.amountLabel).toBe("490 ₽");
          expect(view.message.length).toBeGreaterThan(0);
        },
      ),
    );
  });

  it("never renders the active-only lines outside the active state", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CHECKOUT_RETURN_STATES),
        fc.boolean(),
        (state, reachable) => {
          const view = show(
            decide({
              providerReachable: reachable,
              activation:
                state === "active"
                  ? activation({
                      status: "active",
                      nextChargeAt: new Date("2026-02-15T12:00:00.000Z"),
                    })
                  : activation({ status: "pending" }),
              providerCardLast4: "4242",
            }),
          );

          expect(view.state === "active" || view.nextChargeAt === null).toBe(
            true,
          );
        },
      ),
    );
  });
});
