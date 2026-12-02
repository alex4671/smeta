import { and, eq, inArray } from "drizzle-orm";

import { subscription } from "../db/billing-schema";
import { db } from "../db/db.server";
import { transitionLog } from "../state-machine";
import { billingLog } from "./billing-log.server";
import { billingConfig } from "./config.server";
import { revokeAutopaymentConsent } from "./consent.server";
import {
  subscriptionPhase,
  type SubscriptionPhase,
} from "./subscription.server";

/**
 * Dunning: the policy for a renewal the provider declined.
 *
 * A decline is classified, not merely counted. A retryable one — insufficient
 * funds, an unavailable issuer, a timeout, or a reason we do not recognise —
 * moves the subscription to `past_due`, keeps access through the configured
 * window and schedules the next attempt on the ladder. A permanent one — an
 * expired card, a revoked permission, a restricted method, suspected fraud —
 * clears the stored method, requires a new consent and stops attempts. When
 * the ladder is exhausted (or the window ends first) the row is suspended.
 *
 * The renewal tick asks this module what to do; the billing page only renders
 * the outcome. Unknown reasons stay retryable on purpose: cutting access off
 * because of a decline code we have never seen is the worse mistake.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type DeclineClassification = "retryable" | "permanent";

/**
 * The provider's decline reasons that a retry cannot fix: the stored method
 * itself is dead, or the payer must give a new consent.
 */
const PERMANENT_DECLINES = new Set([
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
  // A payment the merchant cancelled is final; there is nothing to retry.
  "merchant_canceled",
  "merchant_cancelled",
  "canceled_by_merchant",
  "cancelled_by_merchant",
]);

/**
 * The declines a later attempt can plausibly fix, plus transport failures.
 * Anything not listed here is also retryable (see `classifyDecline`).
 */
const RETRYABLE_DECLINES = new Set([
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
]);

/**
 * Normalise a stored reason before lookup. The renewal tick stores gateway
 * failures as `gateway:<kind>` or `gateway:<code>`, so the prefix is dropped
 * and separators are folded to underscores.
 */
function normaliseReason(reason: string | null | undefined): string {
  if (!reason) return "";

  return reason
    .trim()
    .toLowerCase()
    .replace(/^gateway:/, "")
    .replace(/[\s-]+/g, "_");
}

/**
 * Pure classification of one decline. Unknown, empty and missing reasons are
 * retryable, because a misread decline must not end a payer's access.
 */
export function classifyDecline(
  reason: string | null | undefined,
): DeclineClassification {
  const normalised = normaliseReason(reason);

  if (PERMANENT_DECLINES.has(normalised)) return "permanent";
  if (RETRYABLE_DECLINES.has(normalised)) return "retryable";

  return "retryable";
}

const DECLINE_MESSAGES: Record<string, string> = {
  insufficient_funds: "Платёж отклонён из-за недостатка средств.",
  issuer_unavailable: "Банк-эмитент недоступен.",
  call_issuer: "Банк-эмитент просит плательщика связаться с ним.",
  card_expired: "Срок действия сохранённой карты истёк.",
  expired_card: "Срок действия сохранённой карты истёк.",
  permission_revoked: "Банк отозвал разрешение на автоматические платежи.",
  revoked_permission: "Банк отозвал разрешение на автоматические платежи.",
  payment_method_restricted: "Способ оплаты ограничен или заблокирован.",
  restricted_method: "Способ оплаты ограничен или заблокирован.",
  method_restricted: "Способ оплаты ограничен или заблокирован.",
  fraud_suspected: "Платёж отклонён по подозрению в мошенничестве.",
  invalid_card: "Карта не подходит для автоматических платежей.",
  card_invalid: "Карта не подходит для автоматических платежей.",
  unsupported_card:
    "Этот тип карты не поддерживается для автоматических платежей.",
  card_not_supported:
    "Этот тип карты не поддерживается для автоматических платежей.",
  country_not_supported: "Карты из этой страны не поддерживаются.",
  unsupported_country: "Карты из этой страны не поддерживаются.",
  merchant_canceled: "Платёж отменён платёжным провайдером.",
  merchant_cancelled: "Платёж отменён платёжным провайдером.",
  canceled_by_merchant: "Платёж отменён платёжным провайдером.",
  cancelled_by_merchant: "Платёж отменён платёжным провайдером.",
  timeout: "Платёжный провайдер не ответил вовремя.",
  gateway_timeout: "Платёжный провайдер не ответил вовремя.",
  network: "Не удалось связаться с платёжным провайдером.",
  network_error: "Не удалось связаться с платёжным провайдером.",
  gateway_network: "Не удалось связаться с платёжным провайдером.",
  provider_unavailable: "Платёжный провайдер был временно недоступен.",
  service_unavailable: "Платёжный провайдер был временно недоступен.",
  "3d_secure_failed": "Не пройдена проверка 3-D Secure.",
  "3ds_failed": "Не пройдена проверка 3-D Secure.",
  three_d_secure_failed: "Не пройдена проверка 3-D Secure.",
};

/**
 * A human-readable sentence for the stored reason, or null when there is
 * none. The page never invents a state; it renders this string.
 */
export function describeDecline(
  reason: string | null | undefined,
): string | null {
  const normalised = normaliseReason(reason);

  if (!normalised) return null;

  const message = DECLINE_MESSAGES[normalised];

  if (message) return message;

  return classifyDecline(reason) === "permanent"
    ? "Сохранённую карту больше нельзя списать. Добавьте новую карту, чтобы продолжить пользоваться Про."
    : "Платёж отклонён. Мы попробуем ещё раз.";
}

export type DunningFailureOutcome =
  | { status: "past_due"; retryCount: number; nextRetryAt: Date }
  | { status: "suspended"; retryCount: number; nextRetryAt: null }
  | { status: "rebind_required"; retryCount: number; nextRetryAt: null };

/** The one policy every failed renewal is judged by. */
export type DunningDecision =
  | {
      kind: "past_due";
      retryCount: number;
      nextRetryAt: Date;
      classification: "retryable";
    }
  | { kind: "suspended"; retryCount: number; classification: "retryable" }
  | {
      kind: "rebind_required";
      retryCount: number;
      classification: "permanent";
    }
  | { kind: "skip"; reason: "missing_subscription" | "status_changed" };

export type DunningDecisionInput = {
  /** The Subscription phase the row was in; null when the row is gone. */
  phase: SubscriptionPhase | null;
  retryCount: number;
  currentPeriodEnd: Date | null;
  reason: string | null;
  now: Date;
  retryDelaysHours: number[];
  dunningDays: number;
};

/**
 * Decide what one decline does, without touching the database.
 *
 * Permanent declines win: the stored method is dead, so the row asks for a new
 * card and no attempt is scheduled. Everything else increments the attempt
 * count and walks the retry ladder. The ladder and the Dunning window are
 * evaluated together: a retry is scheduled only when it lands strictly before
 * the window end, so access can never end before the next scheduled attempt.
 * An exhausted ladder or a missing window slot suspends the row.
 *
 * Only an active or past-due row can be moved. The check reads the stored
 * status rather than the named phase, because settlement may not have written
 * a window-ended past-due row yet and the conditional SQL would still accept
 * it. Unknown and empty reasons stay retryable.
 */
export function decideDunning({
  phase,
  retryCount: currentRetryCount,
  currentPeriodEnd,
  reason,
  now,
  retryDelaysHours,
  dunningDays,
}: DunningDecisionInput): DunningDecision {
  if (!phase) return { kind: "skip", reason: "missing_subscription" };

  if (phase.status !== "active" && phase.status !== "past_due") {
    return { kind: "skip", reason: "status_changed" };
  }

  const retryCount = currentRetryCount + 1;
  const classification = classifyDecline(reason);

  if (classification === "permanent") {
    return { kind: "rebind_required", retryCount, classification };
  }

  const windowEndsAt = currentPeriodEnd
    ? new Date(currentPeriodEnd.getTime() + dunningDays * DAY_MS)
    : null;
  const delayHours = retryDelaysHours[retryCount - 1];

  if (delayHours === undefined) {
    return { kind: "suspended", retryCount, classification };
  }

  const candidate = new Date(now.getTime() + delayHours * HOUR_MS);

  // Access ends when the window does, so a retry that would land at or after
  // it is not scheduled: the attempt that just failed was the last one.
  if (windowEndsAt && candidate.getTime() >= windowEndsAt.getTime()) {
    return { kind: "suspended", retryCount, classification };
  }

  return {
    kind: "past_due",
    retryCount,
    nextRetryAt: candidate,
    classification,
  };
}

function logDunningDecision(
  phase: SubscriptionPhase | null,
  decision: DunningDecision,
  fallbackFrom: string,
): void {
  if (decision.kind === "skip") {
    transitionLog({
      machine: "dunning",
      from: phase?.name ?? fallbackFrom,
      event: "renewal_declined",
      to: phase?.name ?? fallbackFrom,
      outcome: "rejected",
      reason: decision.reason,
    });

    return;
  }

  transitionLog({
    machine: "dunning",
    from: phase?.name ?? fallbackFrom,
    event: "renewal_declined",
    to: decision.kind,
    outcome: "applied",
  });
}

/**
 * Persist one decline for a subscription.
 *
 * The pure decision says what should happen; this adapter applies it and
 * keeps the conditional SQL that protects against a concurrent writer. A
 * permanent decline clears the stored method and its summary, revokes the
 * autopayment consent with the `dunning` channel and asks for a new card. A
 * retryable one writes the next attempt, or suspends when the ladder or the
 * window says the attempts are over. A row that is gone, no longer active or
 * past due, or changed underneath the update is left alone and logged as a
 * skip. Returns null whenever there is nothing to change.
 */
export async function applyDunningFailure(
  subscriptionId: string,
  reason: string,
  now: Date = new Date(),
): Promise<DunningFailureOutcome | null> {
  const [current] = await db
    .select()
    .from(subscription)
    .where(eq(subscription.id, subscriptionId))
    .limit(1);

  if (!current) {
    logDunningDecision(
      null,
      { kind: "skip", reason: "missing_subscription" },
      "none",
    );
    billingLog("dunning.skipped", {
      subscriptionId,
      reason: "missing_subscription",
    });

    return null;
  }

  const config = billingConfig();
  const phase = subscriptionPhase(current, {
    now,
    dunningDays: config.dunningDays,
  });
  const decision = decideDunning({
    phase,
    retryCount: current.retryCount,
    currentPeriodEnd: current.currentPeriodEnd,
    reason,
    now,
    retryDelaysHours: config.retryDelaysHours,
    dunningDays: config.dunningDays,
  });

  if (decision.kind === "skip") {
    logDunningDecision(phase, decision, phase.name);
    billingLog("dunning.skipped", {
      subscriptionId,
      status: current.status,
    });

    return null;
  }

  if (decision.kind === "rebind_required") {
    const updated = await db
      .update(subscription)
      .set({
        status: "rebind_required",
        retryCount: decision.retryCount,
        lastFailureReason: reason,
        nextRetryAt: null,
        paymentMethodId: null,
        cardLast4: null,
        cardBrand: null,
        cardExpiryMonth: null,
        cardExpiryYear: null,
        renewalClaimedAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(subscription.id, subscriptionId),
          inArray(subscription.status, ["active", "past_due"]),
        ),
      )
      .run();

    if (updated.changes === 0) {
      logDunningDecision(
        phase,
        { kind: "skip", reason: "status_changed" },
        phase.name,
      );
      billingLog("dunning.skipped", {
        subscriptionId,
        reason: "status_changed",
      });

      return null;
    }

    // The stored method is gone, so the old consent no longer authorises
    // anything. A new checkout must record a new one.
    await revokeAutopaymentConsent(current.userId, "dunning", now);

    billingLog("dunning.rebind_required", {
      subscriptionId,
      reason,
      retryCount: decision.retryCount,
    });
    logDunningDecision(phase, decision, phase.name);

    return {
      status: "rebind_required",
      retryCount: decision.retryCount,
      nextRetryAt: null,
    };
  }

  const nextRetryAt =
    decision.kind === "past_due" ? decision.nextRetryAt : null;
  const status = nextRetryAt ? "past_due" : "suspended";

  const updated = await db
    .update(subscription)
    .set({
      status,
      retryCount: decision.retryCount,
      lastFailureReason: reason,
      nextRetryAt,
      updatedAt: now,
    })
    .where(
      and(
        eq(subscription.id, subscriptionId),
        inArray(subscription.status, ["active", "past_due"]),
      ),
    )
    .run();

  if (updated.changes === 0) {
    logDunningDecision(
      phase,
      { kind: "skip", reason: "status_changed" },
      phase.name,
    );
    billingLog("dunning.skipped", {
      subscriptionId,
      reason: "status_changed",
    });

    return null;
  }

  billingLog(status === "past_due" ? "dunning.retry" : "dunning.suspended", {
    subscriptionId,
    reason,
    retryCount: decision.retryCount,
    nextRetryAt: nextRetryAt?.toISOString() ?? null,
  });
  logDunningDecision(phase, decision, phase.name);

  return status === "past_due" && nextRetryAt
    ? {
        status: "past_due",
        retryCount: decision.retryCount,
        nextRetryAt,
      }
    : {
        status: "suspended",
        retryCount: decision.retryCount,
        nextRetryAt: null,
      };
}
