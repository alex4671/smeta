import type { ActivationOutcome } from "./activation.server";
import type { GatewayErrorKind } from "./gateway.server";
import type { PaymentRow } from "./subscription.server";

/**
 * The checkout return view: what the browser is told after the provider sends
 * it back. One pure selector turns the stored Payment attempt row, the
 * activation outcome and whether the provider could be reached into a single
 * named state, so the route cannot compose two contradictory results.
 *
 * | state | derived from |
 * | --- | --- |
 * | pending | no provider identifier yet, or the provider holds the payment |
 * | unreachable | the provider fetch threw; transient, never persisted |
 * | active | the activation outcome activated the subscription |
 * | card_not_saved | the payment succeeded but no method was stored |
 * | test_mode | a test payment while the switch is off |
 * | failed | canceled, replaced, stale for the subscription, or generic |
 *
 * "Not found" is not a view: another user's identifier, a missing row and a
 * row that vanished during activation are all a 404 the route throws. A
 * missing row is not an observable state of the payment attempt, so it has no
 * row to render from.
 *
 * Nothing here writes. The unreachable state exists only for this render; the
 * loader's re-fetch and the idempotent activation remain the only writes.
 */

export const CHECKOUT_RETURN_STATES = [
  "active",
  "pending",
  "card_not_saved",
  "test_mode",
  "failed",
  "unreachable",
] as const;

export type CheckoutReturnState = (typeof CHECKOUT_RETURN_STATES)[number];

export type CheckoutReturnView = {
  state: CheckoutReturnState;
  paymentId: string;
  amountLabel: string;
  nextChargeAt: string | null;
  cardLast4: string | null;
  message: string;
};

export type CheckoutReturnDecision =
  | { kind: "view"; view: CheckoutReturnView }
  | { kind: "not_found" };

export type CheckoutReturnInput = {
  payment: Pick<PaymentRow, "id" | "providerPaymentId">;
  /** False when the provider fetch threw. Transient, never stored. */
  providerReachable: boolean;
  providerErrorKind?: GatewayErrorKind | "unknown";
  /** Null before the provider was asked; the adapter's outcome after. */
  activation: ActivationOutcome | null;
  providerCardLast4?: string | null;
  amountLabel: string;
  /** The plan the payment was for; the title names it instead of "Про". */
  planName?: string | null;
  /**
   * The automatic refund written for a replaced checkout or a duplicate
   * initial payment. Null when the payment did not produce one.
   */
  refund?: { status: string; amountLabel: string } | null;
};

const PENDING_BEFORE_FETCH =
  "Ждём подтверждения платежа от провайдера. Обновите страницу через минуту.";

function view(
  state: CheckoutReturnState,
  payment: CheckoutReturnInput["payment"],
  amountLabel: string,
  message: string,
  extra: {
    nextChargeAt?: Date | string | null;
    cardLast4?: string | null;
  } = {},
): CheckoutReturnDecision {
  const nextChargeAt =
    extra.nextChargeAt === null || extra.nextChargeAt === undefined
      ? null
      : typeof extra.nextChargeAt === "string"
        ? extra.nextChargeAt
        : extra.nextChargeAt.toISOString();

  return {
    kind: "view",
    view: {
      state,
      paymentId: payment.id,
      amountLabel,
      nextChargeAt,
      cardLast4: extra.cardLast4 ?? null,
      message,
    },
  };
}

/**
 * One named view for one return. The order is the route's history: a payment
 * the provider never saw is "waiting", an unreachable provider is not a
 * result, and only the activation outcome can say what happened.
 */
export function checkoutReturnView(
  input: CheckoutReturnInput,
): CheckoutReturnDecision {
  const { payment, amountLabel } = input;

  // The provider has not been asked yet. A terminal row that somehow has no
  // provider identifier keeps the old waiting view rather than inventing a
  // result from a local failure.
  if (!payment.providerPaymentId) {
    return view("pending", payment, amountLabel, PENDING_BEFORE_FETCH);
  }

  if (!input.providerReachable) {
    const kind = input.providerErrorKind ?? "unknown";

    return view(
      "unreachable",
      payment,
      amountLabel,
      "Не удалось связаться с платёжным провайдером, чтобы подтвердить платёж (" +
        kind +
        "). Обновите страницу через минуту; ничего не потеряно.",
    );
  }

  const activation = input.activation;

  // Defensive: a reachable provider always yields an outcome. Without one
  // there is no result to render and no failure to report.
  if (!activation) {
    return view("pending", payment, amountLabel, PENDING_BEFORE_FETCH);
  }

  const cardLast4 = input.providerCardLast4 ?? null;

  switch (activation.status) {
    case "active":
      const activeMessage =
        input.planName && input.planName !== "Про"
          ? `Тариф «${input.planName}» активирован. Способ оплаты будет списываться автоматически в начале каждого нового периода.`
          : "Про активирован. Способ оплаты будет списываться автоматически в начале каждого нового периода.";

      return view("active", payment, amountLabel, activeMessage, {
        nextChargeAt: activation.nextChargeAt,
        cardLast4,
      });
    case "pending":
      return view(
        "pending",
        payment,
        amountLabel,
        "Платёж всё ещё в ожидании. Обновите страницу через минуту; она обновится, как только провайдер подтвердит платёж.",
        { cardLast4 },
      );
    case "card_not_saved":
      return view(
        "card_not_saved",
        payment,
        amountLabel,
        "Платёж прошёл, но карту не удалось сохранить для автоматического продления, поэтому подписка не активирована. Обратитесь в поддержку, и мы поможем.",
      );
    case "test_payment":
      return view(
        "test_mode",
        payment,
        amountLabel,
        "Это был тестовый платёж. Реальные деньги не списывались, доступ Про не активирован.",
      );
    case "stale":
      return view(
        "failed",
        payment,
        amountLabel,
        input.refund
          ? refundMessage(input.refund, "stale")
          : "Платёж относится к периоду, который уже прошёл, поэтому подписка не была продлена. Если кажется, что деньги списали дважды, обратитесь в поддержку.",
      );
    case "failed":
      return view(
        "failed",
        payment,
        amountLabel,
        activation.reason === "superseded" && input.refund
          ? refundMessage(input.refund, "replaced")
          : failedMessage(activation.reason),
      );
    case "not_found":
      return { kind: "not_found" };
  }
}

function failedMessage(reason: string): string {
  if (reason === "canceled") return "Платёж отменён. Деньги не будут списаны.";

  if (reason === "superseded") {
    return "Этот платёж относился к заменённому оформлению, поэтому доступ по нему не предоставлен. Если деньги списались, обратитесь в поддержку.";
  }

  return "Платёж не завершён. Деньги не будут списаны; можно попробовать снова.";
}

/** The copy for a stray charge the app has already put into a refund row. */
function refundMessage(
  refund: { status: string; amountLabel: string },
  context: "replaced" | "stale",
): string {
  const prefix =
    context === "replaced"
      ? "Этот платёж относился к заменённому оформлению и не дал доступа к Про. "
      : "Этот платёж не дал доступа к Про. ";

  if (refund.status === "succeeded") {
    return (
      prefix +
      "Сумма " +
      refund.amountLabel +
      " возвращена на карту автоматически."
    );
  }

  if (refund.status === "pending") {
    return (
      prefix +
      "Возврат " +
      refund.amountLabel +
      " выполняется автоматически; деньги вернутся на карту."
    );
  }

  return (
    prefix +
    "Возврат " +
    refund.amountLabel +
    " не удалось выполнить автоматически; обратитесь в поддержку."
  );
}
