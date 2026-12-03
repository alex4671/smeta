/**
 * The pure promo-code policy: how a code is normalised, whether its window is
 * open and what it takes off a price. It has no clock of its own and no
 * database; the checkout passes the moment and the server module owns the
 * usage counters and the evidence rows.
 *
 * A discount applies to the first period only. The catalogue price, not the
 * discounted one, is what the Subscription stores, so the next renewal is the
 * ordinary price; the Payment and both Consents freeze the amount actually
 * charged. A code may never leave less than one rouble to pay, because a
 * zero-amount charge cannot reserve a payment method and is not a sale.
 */

export type PromoKind = "percent" | "fixed";

/** The columns the policy reads; a `promo_code` row fits. */
export type PromoRule = {
  active: boolean;
  kind: PromoKind;
  percentOff: number | null;
  amountOffMinor: number | null;
  startsAt: Date | null;
  endsAt: Date | null;
};

export type PromoInactiveReason = "inactive" | "not_started" | "expired";

export type PromoState =
  | { kind: "usable" }
  | { kind: "inactive"; reason: PromoInactiveReason };

/** The smallest charge a code may leave; the provider cannot take less. */
export const PROMO_MINIMUM_CHARGE_MINOR = 100;

/**
 * An abandoned checkout must not consume a limited code forever. A reserved
 * redemption stops counting one day after it was written; an applied one
 * counts for good.
 */
export const PROMO_RESERVATION_TTL_MS = 24 * 60 * 60 * 1000;

const CODE_PATTERN = /^[A-Z0-9_-]{3,40}$/;

/** The stored form of a code: trimmed, ASCII, upper case. */
export function normalizePromoCode(value: string): string | null {
  const code = value.trim().toUpperCase();

  return CODE_PATTERN.test(code) ? code : null;
}

/** Open, not started, expired or switched off. Window bounds are inclusive. */
export function promoState(rule: PromoRule, now: Date): PromoState {
  if (!rule.active) return { kind: "inactive", reason: "inactive" };

  if (rule.startsAt && now.getTime() < rule.startsAt.getTime()) {
    return { kind: "inactive", reason: "not_started" };
  }

  if (rule.endsAt && now.getTime() > rule.endsAt.getTime()) {
    return { kind: "inactive", reason: "expired" };
  }

  return { kind: "usable" };
}

export type PromoPrice = {
  discountMinor: number;
  amountMinor: number;
};

/**
 * What a usable rule takes off a positive price. Returns null for a malformed
 * rule or a discount that would leave less than the minimum charge, so the
 * caller can refuse the code instead of silently charging something odd.
 */
export function promoDiscount(
  rule: PromoRule,
  priceMinor: number,
): PromoPrice | null {
  if (!Number.isSafeInteger(priceMinor) || priceMinor <= 0) return null;

  let discountMinor: number;

  if (rule.kind === "percent") {
    if (
      rule.percentOff === null ||
      !Number.isInteger(rule.percentOff) ||
      rule.percentOff < 1 ||
      rule.percentOff > 99
    ) {
      return null;
    }

    discountMinor = Math.round((priceMinor * rule.percentOff) / 100);
  } else {
    if (
      rule.amountOffMinor === null ||
      !Number.isSafeInteger(rule.amountOffMinor) ||
      rule.amountOffMinor <= 0
    ) {
      return null;
    }

    discountMinor = Math.min(rule.amountOffMinor, priceMinor);
  }

  const amountMinor = priceMinor - discountMinor;

  if (
    discountMinor <= 0 ||
    amountMinor < PROMO_MINIMUM_CHARGE_MINOR ||
    !Number.isSafeInteger(amountMinor)
  ) {
    return null;
  }

  return { discountMinor, amountMinor };
}
