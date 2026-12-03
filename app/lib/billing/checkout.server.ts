import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { payment, subscription } from "../db/billing-schema";
import { db } from "../db/db.server";
import type { Session } from "../auth/auth.server";
import { clientIp } from "../auth/rate-limit.server";
import { checkoutConsentGiven } from "../legal/consent";
import { formatRuDate } from "../utils/dates";
import { appLink } from "../auth/urls";
import { applyProviderPayment } from "./activation.server";
import { sendSubscriptionCancelledEmail } from "./billing-emails.server";
import { billingLog } from "./billing-log.server";
import { billingConfig, checkoutConfigurationError } from "./config.server";
import { recordCheckoutConsents, recordConsent } from "./consent.server";
import {
  createInitialPayment,
  GatewayError,
  getPayment,
} from "./gateway.server";
import {
  addMonthsClamped,
  formatInterval,
  formatRub,
  getPlan,
  monthWord,
  isPlanEnabled,
  type Plan,
} from "./plans.server";
import {
  PromoReservationError,
  releasePromoForPayment,
  releasePromoInTransaction,
  reservePromo,
  resolvePromoForCheckout,
  type PromoRow,
} from "./promo.server";
import {
  chargeReceipt,
  logReceiptDecision,
  receiptBlockedMessage,
  receiptPhase,
} from "./receipts.server";
import { cancelNowWithRefund, type CancelNowOutcome } from "./refunds.server";
import {
  cancelAtPeriodEnd,
  clearPendingPlanChange,
  getSubscriptionForUser,
  prepareIncompleteSubscription,
  prepareRecoverySubscription,
  removePaymentMethod,
  resumeSubscription,
  resumeSubscriptionCheck,
  schedulePlanChange,
  updateSubscription,
  type BillingTransaction,
  type PaymentRow,
  type SubscriptionRow,
} from "./subscription.server";

/**
 * The one billing flow entry point. Routes parse nothing: they hand the
 * request, the submitted form and the session to this module and map the
 * discriminated union. Later tickets add cancellation and card-removal intents
 * to the same switch.
 */

export type BillingActionData = {
  ok?: string;
  error?: string;
  /** Where the browser should go to pay; the page renders it as a real link. */
  confirmationUrl?: string;
};

export type BillingOutcome =
  | { type: "result"; data: BillingActionData; status: number }
  | { type: "redirect"; response: Response };

/**
 * The price one checkout attempt is actually for. A promo changes the amount
 * charged and frozen on the Payment and the Consents, but never the plan: the
 * Subscription keeps the catalogue terms and the next renewal is the ordinary
 * price.
 */
export type CheckoutPrice = {
  plan: Plan;
  amountMinor: number;
  currency: string;
  discountMinor: number;
  promo: PromoRow | null;
  promoCode: string | null;
};

function cataloguePrice(plan: Plan): CheckoutPrice {
  return {
    plan,
    amountMinor: plan.amountMinor,
    currency: plan.currency,
    discountMinor: 0,
    promo: null,
    promoCode: null,
  };
}

/**
 * Every mutation the billing section accepts, as one enum. `cancel-now` is the
 * option that stops access immediately and asks `refunds.server.ts` for the
 * unused part of the paid period; the other two keep access to the period end.
 */
const intents = z.enum([
  "checkout",
  "schedule-plan-change",
  "clear-plan-change",
  "cancel-at-period-end",
  "cancel-now",
  "remove-card",
  "resume-subscription",
]);

function formString(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function accessEndLabel(row: SubscriptionRow): string {
  return row.currentPeriodEnd
    ? formatRuDate(row.currentPeriodEnd)
    : "конец текущего периода";
}

function result(data: BillingActionData, status = 200): BillingOutcome {
  return { type: "result", data, status };
}

function planDescription(plan: Plan): string {
  return plan.name + ": подписка, " + formatInterval(plan);
}

type CancelNowCanceled = Extract<CancelNowOutcome, { status: "canceled" }>;

/**
 * One sentence the page can show as-is: when access ended, and what happened
 * to the money. A pending refund is stated as pending because the tick, not
 * the user, finishes it.
 */
function cancelNowMessage(outcome: CancelNowCanceled): string {
  const ended = formatRuDate(outcome.endedAt);
  const refund = outcome.refund;

  if (refund) {
    const amount = formatRub(refund.amountMinor);

    if (refund.status === "succeeded") {
      return (
        "Подписка отменена. Доступ закончился " +
        ended +
        ", сумма " +
        amount +
        " возвращена на карту."
      );
    }

    if (refund.status === "pending") {
      return (
        "Подписка отменена. Доступ закончился " +
        ended +
        ". Возврат " +
        amount +
        " в ожидании и будет повторён автоматически; ничего делать не нужно."
      );
    }

    return (
      "Подписка отменена. Доступ закончился " +
      ended +
      ". Возврат " +
      amount +
      " не удалось выполнить; обратитесь в поддержку."
    );
  }

  switch (outcome.noRefundReason) {
    case "test_charge":
      return (
        "Подписка отменена. Доступ закончился " +
        ended +
        ". Последний платёж был тестовым, поэтому реальные деньги не возвращались."
      );
    case "nothing_unused":
      return (
        "Подписка отменена. Доступ закончился " +
        ended +
        ". Оплаченный период уже закончился, возвращать нечего."
      );
    case "missing_provider_payment":
      return (
        "Подписка отменена. Доступ закончился " +
        ended +
        ". Не удалось сопоставить платёж со списанием провайдера, поэтому возврат не выполнен; обратитесь в поддержку."
      );
    default:
      return (
        "Подписка отменена. Доступ закончился " +
        ended +
        ". Успешного платежа для возврата нет, поэтому возврат не выполнен."
      );
  }
}

function gatewayFailure(error: GatewayError): BillingOutcome {
  billingLog("gateway.error", {
    kind: error.kind,
    code: error.code,
    status: error.status,
    retryable: error.retryable,
  });

  if (error.retryable) {
    return result(
      {
        error:
          "Платёжный провайдер временно недоступен. Деньги не списаны; попробуйте через минуту.",
      },
      502,
    );
  }

  return result(
    {
      error:
        "Платёжный провайдер отклонил запрос. Деньги не списаны; попробуйте ещё раз.",
    },
    502,
  );
}

/**
 * What a checkout submit does with the Subscription and any pending Initial
 * payment it finds. The decision is pure; `prepareCheckout` below persists it.
 *
 * | preparation | stored signal | outcome |
 * | --- | --- | --- |
 * | active | the Subscription is active | refuse the purchase |
 * | reusable | a pending attempt matches the plan and has no provider page | reuse its row and idempotency key |
 * | needs_provider_verification | a matching pending attempt has a provider id and a page | fetch the provider copy before reusing the page |
 * | abandon_and_replace | the newest pending attempt is the one the caller proved terminal | close it as `provider_abandoned` and write a replacement |
 * | fresh | anything else | close a non-matching attempt as `superseded` and write a replacement |
 */
export type CheckoutPreparation =
  | { kind: "active"; subscription: SubscriptionRow }
  | { kind: "reusable"; subscription: SubscriptionRow; payment: PaymentRow }
  | {
      kind: "needs_provider_verification";
      subscription: SubscriptionRow;
      payment: PaymentRow;
      /** The stored page to hand back if the provider cannot be reached. */
      confirmationUrl: string;
    }
  | {
      kind: "abandon_and_replace";
      subscription: SubscriptionRow;
      payment: PaymentRow;
    }
  | {
      kind: "fresh";
      subscription: SubscriptionRow | null;
      /** A pending attempt whose price must never activate. */
      supersede: PaymentRow | null;
    };

/**
 * A pending initial payment belongs to the plan it was created for. Reusing it
 * for another plan would charge the old price with the old key, so the request
 * and the stored row have to agree on the plan, amount and currency first.
 * This is the only definition of a reusable pending attempt.
 */
function pendingPaymentMatchesPlan(
  current: SubscriptionRow,
  pending: PaymentRow,
  plan: Plan,
  price: CheckoutPrice = cataloguePrice(plan),
): boolean {
  return (
    current.planId === plan.id &&
    pending.amountMinor === price.amountMinor &&
    pending.currency.toUpperCase() === price.currency.toUpperCase() &&
    // A row written before payment carried a plan identifier is still allowed
    // to match: its amount already proved which catalogue entry it was for.
    (pending.planId === null ||
      pending.planId === undefined ||
      pending.planId === plan.id) &&
    (pending.promoCodeId ?? null) === (price.promo?.id ?? null)
  );
}

/**
 * Ask what a checkout submit should do, without touching the database. The
 * caller reads the current Subscription and the newest pending Initial payment
 * and freezes the plan from the server catalogue; this function names the
 * outcome. A rejected active purchase is the only refusal; every other outcome
 * ends in a row the persistence adapter can write.
 */
export function decideCheckoutPreparation({
  current,
  pending,
  plan,
  price = cataloguePrice(plan),
  abandonPaymentId = null,
}: {
  current: SubscriptionRow | null;
  /** The newest pending Initial payment for the subscription, if any. */
  pending: PaymentRow | null;
  plan: Plan;
  /** The exact amount and promo this request is for. */
  price?: CheckoutPrice;
  /** A pending attempt the caller has proved unusable at the provider. */
  abandonPaymentId?: string | null;
}): CheckoutPreparation {
  if (current?.status === "active") {
    return { kind: "active", subscription: current };
  }

  // A matching attempt is reusable unless the caller has proved its provider
  // page terminal. A second submit before the provider answered reuses the
  // stored key instead of creating another charge.
  if (
    current &&
    pending &&
    pending.id !== abandonPaymentId &&
    pendingPaymentMatchesPlan(current, pending, plan, price)
  ) {
    return pending.confirmationUrl && pending.providerPaymentId
      ? {
          kind: "needs_provider_verification",
          subscription: current,
          payment: pending,
          confirmationUrl: pending.confirmationUrl,
        }
      : { kind: "reusable", subscription: current, payment: pending };
  }

  if (current && pending && pending.id === abandonPaymentId) {
    return {
      kind: "abandon_and_replace",
      subscription: current,
      payment: pending,
    };
  }

  return {
    kind: "fresh",
    subscription: current,
    // A different plan, a changed price or a provider-terminal attempt is
    // closed in the same transaction that writes its replacement.
    supersede: pending ?? null,
  };
}

/** What the transaction wrote; `fresh` means a new attempt was created. */
type PreparedCheckout =
  | { kind: "active"; subscription: SubscriptionRow }
  | { kind: "reusable"; subscription: SubscriptionRow; payment: PaymentRow }
  | {
      kind: "needs_provider_verification";
      subscription: SubscriptionRow;
      payment: PaymentRow;
      confirmationUrl: string;
    }
  | { kind: "fresh"; subscription: SubscriptionRow; payment: PaymentRow };

function pendingInitialPayment(subscriptionId: string): PaymentRow | null {
  return (
    db
      .select()
      .from(payment)
      .where(
        and(
          eq(payment.subscriptionId, subscriptionId),
          eq(payment.kind, "initial"),
          eq(payment.status, "pending"),
        ),
      )
      .orderBy(desc(payment.createdAt))
      .limit(1)
      .get() ?? null
  );
}

type PrepareCheckoutInput = {
  userId: string;
  plan: Plan;
  /** The discounted amount and the promo evidence for this request. */
  price: CheckoutPrice;
  receipt: ReturnType<typeof chargeReceipt>;
  now: Date;
  /** Config for naming the phase the Subscription transition reports. */
  dunningDays: number;
  ipAddress?: string | null;
  userAgent?: string | null;
  /**
   * A pending attempt the caller has proved unusable at the provider. It is
   * closed in the same transaction that writes its replacement, so two racing
   * submits cannot leave two pending rows behind.
   */
  abandonPaymentId?: string | null;
};

/**
 * The persistence adapter over `decideCheckoutPreparation`. The price and the
 * pending row are still decided on the server, in one synchronous SQLite
 * transaction: a second submit sees the same pending row and reuses its stored
 * idempotency key instead of charging twice, and a replacement attempt is
 * written in the same transaction that closes the old one.
 */
function prepareCheckout(
  tx: BillingTransaction,
  {
    userId,
    plan,
    price,
    receipt,
    now,
    dunningDays,
    ipAddress = null,
    userAgent = null,
    abandonPaymentId = null,
  }: PrepareCheckoutInput,
): PreparedCheckout {
  const [current] = tx
    .select()
    .from(subscription)
    .where(eq(subscription.userId, userId))
    .all();

  const pending = current
    ? tx
        .select()
        .from(payment)
        .where(
          and(
            eq(payment.subscriptionId, current.id),
            eq(payment.kind, "initial"),
            eq(payment.status, "pending"),
          ),
        )
        .orderBy(desc(payment.createdAt))
        .limit(1)
        .get()
    : undefined;

  const preparation = decideCheckoutPreparation({
    current: current ?? null,
    pending: pending ?? null,
    plan,
    price,
    abandonPaymentId,
  });

  if (preparation.kind === "active" || preparation.kind === "reusable") {
    return preparation;
  }

  if (preparation.kind === "needs_provider_verification") {
    return preparation;
  }

  // A pending attempt is closed before a replacement is written. It is either
  // a plan change (the old price must never activate) or an attempt the
  // provider has already made terminal (a declined card whose hosted page
  // cannot be reopened).
  const closing =
    preparation.kind === "abandon_and_replace"
      ? preparation.payment
      : preparation.supersede;

  if (closing) {
    tx.update(payment)
      .set({
        status: "failed",
        failureReason:
          closing.id === abandonPaymentId ? "provider_abandoned" : "superseded",
        updatedAt: now,
      })
      .where(eq(payment.id, closing.id))
      .run();
    // The replaced attempt no longer needs its promo use. Releasing it in the
    // same transaction means a plan switch cannot leak a limited code.
    releasePromoInTransaction(tx, closing.id, now);
  }

  // A past-due row is still inside its dunning window. Its access, paid
  // period, saved method and retry ladder survive an abandoned provider
  // page; only the plan terms move until the new payment succeeds. Every
  // other row has no live paid access to preserve, so it starts clean.
  const row =
    current && current.status === "past_due"
      ? prepareRecoverySubscription(tx, {
          existing: current,
          plan,
          dunningDays,
          now,
        })
      : prepareIncompleteSubscription(tx, {
          userId,
          plan,
          dunningDays,
          now,
        });
  const paymentId = randomUUID();
  const pendingPayment: PaymentRow = {
    id: paymentId,
    userId,
    subscriptionId: row.id,
    kind: "initial",
    periodIndex: 0,
    attempt: 1,
    providerPaymentId: null,
    idempotencyKey: "checkout:" + paymentId,
    status: "pending",
    amountMinor: price.amountMinor,
    currency: price.currency,
    planId: plan.id,
    promoCodeId: price.promo?.id ?? null,
    confirmationUrl: null,
    isTest: false,
    cancellationParty: null,
    cancellationReason: null,
    failureReason: null,
    receiptState: receipt.kind === "receipt" ? "pending" : "none",
    createdAt: now,
    updatedAt: now,
    settledAt: null,
  };

  tx.insert(payment).values(pendingPayment).run();

  // The reservation is written in the same transaction as the payment, so the
  // usage counter cannot be raced by a second checkout and a rolled-back
  // preparation leaves no ghost use behind.
  if (price.promo) {
    reservePromo(tx, {
      promo: price.promo,
      code: price.promoCode ?? price.promo.code,
      userId,
      paymentId,
      price: {
        amountMinor: price.amountMinor,
        discountMinor: price.discountMinor,
      },
      originalAmountMinor: plan.amountMinor,
      currency: price.currency,
      now,
      ipAddress,
      userAgent,
    });
  }

  return { kind: "fresh", subscription: row, payment: pendingPayment };
}

export async function runBillingAction(
  request: Request,
  formData: FormData,
  session: Session,
): Promise<BillingOutcome> {
  const parsedIntent = intents.safeParse(formData.get("intent"));

  if (!parsedIntent.success) {
    return result({ error: "Неизвестное действие." }, 400);
  }

  const userId = session.user.id;
  const config = billingConfig();

  switch (parsedIntent.data) {
    // Scheduling is deliberately not a checkout: it writes one identifier and
    // returns, so a planned next period cannot charge the card today.
    case "schedule-plan-change": {
      const plan = getPlan(formString(formData, "planId"));

      if (!plan) {
        return result({ error: "Выберите тариф." }, 400);
      }

      if (!isPlanEnabled(plan, config)) {
        return result({ error: "Этот тариф недоступен." }, 400);
      }

      const existing = await getSubscriptionForUser(userId);

      if (
        !existing ||
        existing.status !== "active" ||
        existing.cancelAtPeriodEnd
      ) {
        return result(
          {
            error:
              "Смена тарифа доступна только для активной подписки без отмены.",
          },
          400,
        );
      }

      if (
        existing.planId === plan.id &&
        existing.amountMinor === plan.amountMinor
      ) {
        return result({ error: "Этот тариф уже действует." }, 400);
      }

      const scheduled = await schedulePlanChange(userId, plan.id);

      if (!scheduled) {
        return result(
          { error: "Смена тарифа недоступна. Обновите страницу." },
          409,
        );
      }

      return result({
        ok:
          plan.name +
          " начнёт действовать со следующего периода. Сейчас ничего не списывается.",
      });
    }

    case "clear-plan-change": {
      const cleared = await clearPendingPlanChange(userId);

      return result({
        ok: cleared
          ? "Запланированная смена тарифа отменена. Продлится текущий тариф."
          : "Запланированной смены тарифа нет.",
      });
    }

    case "checkout": {
      const plan = getPlan(formString(formData, "planId") || "pro-monthly");

      if (!plan) {
        return result({ error: "Выберите тариф." }, 400);
      }

      if (!isPlanEnabled(plan, config)) {
        return result({ error: "Этот тариф недоступен." }, 400);
      }

      if (!checkoutConsentGiven(formData)) {
        return result(
          {
            error:
              "Установите флажок, чтобы разрешить автоматические платежи и обработку персональных данных.",
          },
          400,
        );
      }

      const existing = await getSubscriptionForUser(userId);

      // Only a live entitlement refuses checkout. A past-due row is exactly
      // the case checkout must serve: the payer is adding a working card.
      if (existing && existing.status === "active") {
        return result(
          {
            error:
              "У вас уже есть активная подписка. Управляйте ею на этой странице.",
          },
          400,
        );
      }

      const now = new Date();
      // The pending attempt is read before the code is resolved: a double
      // submit must be allowed to reuse the use it already reserved instead of
      // being refused by the per-user limit it is itself counted in.
      const pending = existing ? pendingInitialPayment(existing.id) : null;
      const promoCode = formString(formData, "promoCode");
      let price = cataloguePrice(plan);

      if (promoCode) {
        const resolution = await resolvePromoForCheckout({
          code: promoCode,
          userId,
          plan,
          now,
          exemptPaymentId: pending?.id ?? null,
        });

        if (!resolution.ok) {
          return result({ error: resolution.error }, 400);
        }

        price = {
          plan,
          amountMinor: resolution.price.amountMinor,
          currency: plan.currency,
          discountMinor: resolution.price.discountMinor,
          promo: resolution.promo,
          promoCode: resolution.code,
        };
      }

      // A typed code is validated before the shop-configured refusal, so the
      // payer learns about a typo instead of an infrastructure message. No row
      // or provider call has happened at this point.
      const configurationError = checkoutConfigurationError(config);

      if (configurationError) {
        return result({ error: configurationError }, 503);
      }

      // The period the receipt covers starts now and runs one interval. The
      // decision is made before any row or provider call: receipts enabled and
      // no payer address means nothing is charged, so an invalid receipt can
      // never reach the provider.
      const receipt = chargeReceipt({
        amountMinor: price.amountMinor,
        currency: price.currency,
        customerEmail: session.user.email,
        planName: plan.name,
        periodStart: now,
        periodEnd: addMonthsClamped(now, plan.intervalMonths),
        config,
      });

      logReceiptDecision({
        flow: "checkout",
        from: receiptPhase("none", config.fiscalMode),
        decision: receipt,
      });

      if (receipt.kind === "blocked") {
        billingLog("receipt.blocked", {
          flow: "checkout",
          reason: receipt.reason,
          planId: plan.id,
        });

        return result(
          { error: receiptBlockedMessage(receipt.reason) },
          receipt.reason === "missing_payer_email" ? 400 : 503,
        );
      }

      // The price and the pending row are decided on the server, in one
      // synchronous SQLite transaction. A second submit sees the same pending
      // row and reuses its stored idempotency key instead of charging twice.
      // The first pass may reuse a pending attempt. Only a provider copy can
      // say whether its hosted page is still usable, so a reused attempt is
      // verified before its confirmation URL is handed back.
      const ipAddress = clientIp(request);
      const userAgent = request.headers.get("user-agent");

      let prepared: PreparedCheckout;

      try {
        prepared = db.transaction((tx) =>
          prepareCheckout(tx, {
            userId,
            plan,
            price,
            receipt,
            now,
            dunningDays: config.dunningDays,
            ipAddress,
            userAgent,
          }),
        );
      } catch (error) {
        if (error instanceof PromoReservationError) {
          return result({ error: error.userMessage }, 400);
        }

        throw error;
      }

      if (prepared.kind === "active") {
        return result(
          {
            error:
              "У вас уже есть активная подписка. Управляйте ею на этой странице.",
          },
          400,
        );
      }

      // A double submit that arrives after the provider answered gets the same
      // page again; no second provider call and no second charge. The provider
      // copy is fetched first: a declined card leaves its order pending but
      // makes the hosted page terminal, and a payment completed in another tab
      // is already activatable. Reusing the stored URL blindly would either
      // strand the payer or postpone access the provider has already granted.
      if (prepared.kind === "needs_provider_verification") {
        const reusable = prepared.payment;
        const confirmationUrl = prepared.confirmationUrl;
        let providerPayment: Awaited<ReturnType<typeof getPayment>> | null =
          null;

        if (reusable.providerPaymentId) {
          try {
            providerPayment = await getPayment(reusable.providerPaymentId);
          } catch (error) {
            billingLog("checkout.verify-failed", {
              paymentId: reusable.id,
              kind: error instanceof GatewayError ? error.kind : "unknown",
            });
          }
        }

        if (!providerPayment) {
          // The provider is unreachable; the stored page is still the best
          // thing to offer, and the sweep settles the payment when it returns.
          billingLog("checkout.reused", {
            paymentId: reusable.id,
            subscriptionId: reusable.subscriptionId,
          });

          return result({
            ok: "Перейдите на страницу оплаты.",
            confirmationUrl,
          });
        }

        const settled = await applyProviderPayment(
          reusable.id,
          providerPayment,
        );

        switch (settled.status) {
          case "active":
            return result({ ok: plan.name + " активирован." });

          case "pending":
            billingLog("checkout.reused", {
              paymentId: reusable.id,
              subscriptionId: reusable.subscriptionId,
            });

            return result({
              ok: "Перейдите на страницу оплаты.",
              confirmationUrl,
            });

          case "card_not_saved":
            return result(
              {
                error:
                  "Платёж прошёл, но способ оплаты не удалось сохранить, поэтому подписка не активирована. Обратитесь в поддержку.",
              },
              502,
            );

          case "test_payment":
            return result(
              {
                error:
                  "Это был тестовый платёж, поэтому доступ Про не активирован.",
              },
              400,
            );

          case "stale":
            return result(
              {
                error:
                  "Этот платёж больше не может активировать подписку. Начните оформление заново.",
              },
              409,
            );

          case "not_found":
            return result(
              {
                error: "Платёж не найден. Начните оформление заново.",
              },
              404,
            );

          case "failed":
            if (
              settled.reason !== "provider_abandoned" &&
              settled.reason !== "canceled"
            ) {
              return result(
                {
                  error:
                    "Платёж не удалось завершить. Начните оформление заново.",
                },
                502,
              );
            }

            // The old hosted page is terminal. Close that attempt and write
            // its replacement in one transaction.
            try {
              prepared = db.transaction((tx) =>
                prepareCheckout(tx, {
                  userId,
                  plan,
                  price,
                  receipt,
                  now,
                  dunningDays: config.dunningDays,
                  ipAddress,
                  userAgent,
                  abandonPaymentId: reusable.id,
                }),
              );
            } catch (error) {
              if (error instanceof PromoReservationError) {
                return result({ error: error.userMessage }, 400);
              }

              throw error;
            }
            break;
        }
      }

      if (prepared.kind === "active") {
        return result(
          {
            error:
              "У вас уже есть активная подписка. Управляйте ею на этой странице.",
          },
          400,
        );
      }

      const { subscription: subscriptionRow, payment: paymentRow } = prepared;

      if (prepared.kind === "fresh") {
        try {
          const consents = await recordCheckoutConsents({
            userId,
            subscriptionId: subscriptionRow.id,
            amountMinor: price.amountMinor,
            currency: price.currency,
            period: formatInterval(plan),
            ipAddress,
            userAgent,
          });

          await updateSubscription(subscriptionRow.id, {
            consentId: consents[0]?.id ?? null,
          });

          billingLog("checkout.started", {
            paymentId: paymentRow.id,
            subscriptionId: subscriptionRow.id,
            planId: plan.id,
            amountMinor: price.amountMinor,
            currency: price.currency,
            promoCode: price.promoCode,
            discountMinor: price.discountMinor,
          });
        } catch (error) {
          await db
            .update(payment)
            .set({
              status: "failed",
              failureReason: "consent_not_recorded",
              receiptState: receipt.kind === "receipt" ? "failed" : "none",
              updatedAt: new Date(),
            })
            .where(eq(payment.id, paymentRow.id));

          await releasePromoForPayment(paymentRow.id);

          billingLog("checkout.failed", {
            paymentId: paymentRow.id,
            reason: "consent_not_recorded",
            error: error instanceof Error ? error.message : "unknown",
          });

          return result(
            {
              error:
                "Не удалось зафиксировать согласие, поэтому деньги не списаны. Попробуйте ещё раз.",
            },
            500,
          );
        }
      }

      let providerPayment;

      try {
        providerPayment = await createInitialPayment({
          amountMinor: price.amountMinor,
          currency: price.currency,
          description: planDescription(plan),
          idempotencyKey: paymentRow.idempotencyKey,
          returnUrl: appLink(
            "/billing/return?payment=" + encodeURIComponent(paymentRow.id),
          ),
          savePaymentMethod: true,
          metadata: { paymentId: paymentRow.id },
          receipt: receipt.kind === "receipt" ? receipt.receipt : undefined,
        });
      } catch (error) {
        if (error instanceof GatewayError) {
          await db
            .update(payment)
            .set({
              status: error.retryable ? "pending" : "failed",
              failureReason: error.kind + ": " + (error.code ?? "unknown"),
              receiptState:
                receipt.kind === "receipt"
                  ? error.retryable
                    ? "pending"
                    : "failed"
                  : "none",
              updatedAt: new Date(),
            })
            .where(eq(payment.id, paymentRow.id));

          if (!error.retryable) await releasePromoForPayment(paymentRow.id);

          return gatewayFailure(error);
        }

        throw error;
      }

      await db
        .update(payment)
        .set({
          providerPaymentId: providerPayment.id,
          confirmationUrl: providerPayment.confirmationUrl,
          isTest: providerPayment.test,
          // The receipt awaits the payment's outcome; activation marks it sent
          // when the charge settles, and a canceled payment never did.
          receiptState:
            receipt.kind === "receipt"
              ? providerPayment.status === "canceled"
                ? "failed"
                : "pending"
              : "none",
          updatedAt: new Date(),
        })
        .where(eq(payment.id, paymentRow.id));

      if (providerPayment.status === "succeeded") {
        const outcome = await applyProviderPayment(
          paymentRow.id,
          providerPayment,
        );

        if (outcome.status === "active") {
          return result({ ok: plan.name + " активирован." });
        }

        if (outcome.status === "card_not_saved") {
          return result(
            {
              error:
                "Платёж прошёл, но способ оплаты не удалось сохранить, поэтому подписка не активирована. Обратитесь в поддержку.",
            },
            502,
          );
        }

        if (outcome.status === "test_payment") {
          return result(
            {
              error:
                "Это был тестовый платёж, поэтому доступ Про не активирован.",
            },
            400,
          );
        }

        return result({ error: "Платёж не удалось активировать." }, 502);
      }

      if (!providerPayment.confirmationUrl) {
        await db
          .update(payment)
          .set({
            status: "failed",
            failureReason: "missing_confirmation_url",
            receiptState: receipt.kind === "receipt" ? "failed" : "none",
            updatedAt: new Date(),
          })
          .where(eq(payment.id, paymentRow.id));

        await releasePromoForPayment(paymentRow.id);

        billingLog("checkout.failed", {
          paymentId: paymentRow.id,
          reason: "missing_confirmation_url",
        });

        return result(
          {
            error:
              "Платёжный провайдер не вернул страницу оплаты. Деньги не списаны; попробуйте ещё раз.",
          },
          502,
        );
      }

      billingLog("checkout.ready", {
        paymentId: paymentRow.id,
        isTest: providerPayment.test,
      });

      return result({
        ok: "Перейдите на страницу оплаты.",
        confirmationUrl: providerPayment.confirmationUrl,
      });
    }

    case "cancel-at-period-end": {
      const row = await cancelAtPeriodEnd(userId);

      if (!row) {
        return result({ error: "Нет подписки для отмены." }, 400);
      }

      // The effective date is the end of the paid period, not now. Repeating
      // the action reuses the stored cancellation timestamp, and the notice's
      // own marker turns the second call into a no-op.
      if (row.currentPeriodEnd) {
        await sendSubscriptionCancelledEmail(row, row.currentPeriodEnd);
      }

      return result({
        ok:
          "Подписка отменена. Доступ Про сохранится до " +
          accessEndLabel(row) +
          "; продления не будет.",
      });
    }

    case "resume-subscription": {
      const existing = await getSubscriptionForUser(userId);
      const now = new Date();

      if (!existing) {
        return result({ error: "Нет подписки для возобновления." }, 400);
      }

      const check = resumeSubscriptionCheck(existing, now);

      if (!check.ok) {
        switch (check.reason) {
          case "not_cancelled":
            return result({
              ok: "Автоматическое продление уже включено. Про остаётся активным.",
            });
          case "no_payment_method":
            return result(
              {
                error:
                  "У этой подписки нет сохранённого способа оплаты, поэтому автоматическое продление нельзя включить снова.",
              },
              400,
            );
          case "period_ended":
            return result(
              {
                error: "Оплаченный период закончился. Оформите новую подписку.",
              },
              400,
            );
          default:
            return result(
              {
                error:
                  "Эту подписку больше нельзя возобновить. Оформите новую подписку.",
              },
              400,
            );
        }
      }

      // Cancellation revoked the autopayment consent. Resuming starts the
      // charges again, so it needs its own authorisation: the explicit
      // "Resume subscription" click is that act, and the fresh row keeps the
      // audit trail append-only.
      let freshConsent;

      try {
        freshConsent = await recordConsent({
          userId,
          subscriptionId: existing.id,
          kind: "autopayment",
          amountMinor: existing.amountMinor,
          currency: existing.currency,
          period:
            existing.intervalMonths + " " + monthWord(existing.intervalMonths),
          ipAddress: clientIp(request),
          userAgent: request.headers.get("user-agent"),
        });
      } catch (error) {
        billingLog("subscription.resume-failed", {
          subscriptionId: existing.id,
          reason: "consent_not_recorded",
          error: error instanceof Error ? error.message : "unknown",
        });

        return result(
          {
            error:
              "Не удалось зафиксировать согласие, поэтому автоматическое продление не возобновлено. Попробуйте ещё раз.",
          },
          500,
        );
      }

      const resumed = await resumeSubscription(userId, freshConsent.id, now);

      // A racing double submit found the row already resumed. That is the
      // requested end state, not an error.
      if (resumed.status === "not_cancelled") {
        return result({
          ok: "Автоматическое продление уже включено. Про остаётся активным.",
        });
      }

      if (resumed.status !== "resumed") {
        // The row moved under this request (period end, another tab). The
        // consent row stays as evidence of what the payer authorised.
        return result(
          {
            error:
              "Не удалось возобновить подписку. Обновите страницу и попробуйте ещё раз.",
          },
          409,
        );
      }

      billingLog("subscription.resumed", {
        subscriptionId: existing.id,
        consentId: freshConsent.id,
      });

      if (resumed.subscription.status === "past_due") {
        const retry = resumed.subscription.nextRetryAt;

        return result({
          ok: retry
            ? "Автоматические платежи снова включены. Следующая попытка запланирована на " +
              formatRuDate(retry) +
              "."
            : "Автоматические платежи снова включены.",
        });
      }

      return result({
        ok:
          "Подписка возобновлена. Про остаётся активным, продление произойдёт " +
          accessEndLabel(resumed.subscription) +
          ".",
      });
    }

    case "cancel-now": {
      const outcome = await cancelNowWithRefund(userId, "account");

      if (outcome.status === "no_subscription") {
        return result({ error: "Нет подписки для отмены." }, 400);
      }

      // Access ended when the cancellation happened, so that instant — not the
      // old period end — is what the confirmation states.
      const stopped = await getSubscriptionForUser(userId);

      if (stopped) {
        await sendSubscriptionCancelledEmail(stopped, outcome.endedAt);
      }

      return result({ ok: cancelNowMessage(outcome) });
    }

    case "remove-card": {
      const row = await removePaymentMethod(userId);

      if (!row) {
        return result(
          { error: "Нет сохранённого способа оплаты для удаления." },
          400,
        );
      }

      // Removing the card stops the next charge exactly like a cancellation,
      // so the payer gets the same notice with the same effective date. The
      // email module never throws, so a mail problem cannot fail the action.
      if (row.currentPeriodEnd) {
        await sendSubscriptionCancelledEmail(row, row.currentPeriodEnd);
      }

      return result({
        ok:
          "Способ оплаты удалён. Будущих списаний не будет; доступ Про сохранится до " +
          accessEndLabel(row) +
          ".",
      });
    }
  }
}
