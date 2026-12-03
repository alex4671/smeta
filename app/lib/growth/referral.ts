/**
 * The pure referral policy: what a code looks like and whether a qualified
 * signup earns a reward. The server module owns the tables, the code
 * generation and the payout; this file has no clock and no database.
 *
 * A reward is thirty bonus days on the referrer's paid period. It is paid only
 * after the referee's first successful payment, and only when the payer is a
 * different person by the evidence we can actually see: a different account
 * and a different stored card. A referrer may earn at most five rewards in a
 * rolling thirty-day window, which stops a ring of accounts on one card from
 * farming unlimited free months.
 */

export const REFERRAL_REWARD_DAYS = 30;
export const REFERRAL_REWARD_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const REFERRAL_MAX_REWARDS_PER_WINDOW = 5;

const CODE_PATTERN = /^[A-Z0-9]{4,32}$/;

/** The stored form of a shared code: trimmed and upper case. */
export function normalizeReferralCode(value: string): string | null {
  const code = value.trim().toUpperCase();

  return CODE_PATTERN.test(code) ? code : null;
}

export type ReferralRewardRejection =
  | "self_referral"
  | "same_payment_method"
  | "reward_limit";

export type ReferralRewardDecision =
  | { reward: true; days: number }
  | { reward: false; reason: ReferralRewardRejection };

export type ReferralRewardInput = {
  referrerUserId: string;
  refereeUserId: string;
  /** The stored card the referee's first payment used, when known. */
  refereePaymentMethodId: string | null;
  /** The referrer's currently stored card, when they have one. */
  referrerPaymentMethodId: string | null;
  /** Rewards this referrer earned inside the rolling window. */
  rewardsInWindow: number;
  maxRewardsInWindow?: number;
};

/**
 * Decide whether one qualifying payment earns the referrer a reward. Checks
 * run in order and the first refusal wins: a self-referral is refused whatever
 * card was used, and a reachable card cap cannot be bypassed by a fresh
 * account. A missing method on either side is not evidence of abuse, so it
 * stays rewardable instead of failing closed on sparse data.
 */
export function referralRewardDecision(
  input: ReferralRewardInput,
): ReferralRewardDecision {
  if (input.referrerUserId === input.refereeUserId) {
    return { reward: false, reason: "self_referral" };
  }

  if (
    input.refereePaymentMethodId &&
    input.referrerPaymentMethodId &&
    input.refereePaymentMethodId === input.referrerPaymentMethodId
  ) {
    return { reward: false, reason: "same_payment_method" };
  }

  const cap = input.maxRewardsInWindow ?? REFERRAL_MAX_REWARDS_PER_WINDOW;

  if (input.rewardsInWindow >= cap) {
    return { reward: false, reason: "reward_limit" };
  }

  return { reward: true, days: REFERRAL_REWARD_DAYS };
}
