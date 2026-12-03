import { describe, expect, it } from "vitest";

import {
  REFERRAL_MAX_REWARDS_PER_WINDOW,
  REFERRAL_REWARD_DAYS,
  REFERRAL_REWARD_WINDOW_MS,
  normalizeReferralCode,
  referralRewardDecision,
} from "../../app/lib/growth/referral";

const base = {
  referrerUserId: "user-a",
  refereeUserId: "user-b",
  refereePaymentMethodId: "method-b",
  referrerPaymentMethodId: "method-a",
  rewardsInWindow: 0,
  maxRewardsInWindow: REFERRAL_MAX_REWARDS_PER_WINDOW,
};

describe("referral code normalisation", () => {
  it("folds case and trims a shared code", () => {
    expect(normalizeReferralCode("  ab12cd ")).toBe("AB12CD");
  });

  it("rejects empty or implausible codes", () => {
    expect(normalizeReferralCode("")).toBeNull();
    expect(normalizeReferralCode("ab")).toBeNull();
    expect(normalizeReferralCode("ПРИГЛАШЕНИЕ")).toBeNull();
    expect(normalizeReferralCode("a".repeat(33))).toBeNull();
  });
});

describe("referral reward decision", () => {
  it("pays thirty bonus days for a distinct payer", () => {
    expect(referralRewardDecision(base)).toEqual({
      reward: true,
      days: REFERRAL_REWARD_DAYS,
    });
    expect(REFERRAL_REWARD_DAYS).toBe(30);
  });

  it("refuses a self-referral before looking at cards", () => {
    expect(
      referralRewardDecision({
        ...base,
        refereeUserId: "user-a",
      }),
    ).toEqual({ reward: false, reason: "self_referral" });
  });

  it("refuses a referee paying with the referrer's card", () => {
    expect(
      referralRewardDecision({
        ...base,
        refereePaymentMethodId: "method-a",
      }),
    ).toEqual({ reward: false, reason: "same_payment_method" });
  });

  it("keeps the decision open when the payer method is unknown", () => {
    expect(
      referralRewardDecision({
        ...base,
        refereePaymentMethodId: null,
      }),
    ).toEqual({ reward: true, days: REFERRAL_REWARD_DAYS });
    expect(
      referralRewardDecision({
        ...base,
        referrerPaymentMethodId: null,
      }),
    ).toEqual({ reward: true, days: REFERRAL_REWARD_DAYS });
  });

  it("caps a referrer at the rolling-window allowance", () => {
    expect(
      referralRewardDecision({
        ...base,
        rewardsInWindow: REFERRAL_MAX_REWARDS_PER_WINDOW,
      }),
    ).toEqual({ reward: false, reason: "reward_limit" });
  });

  it("has a thirty-day rolling window", () => {
    expect(REFERRAL_REWARD_WINDOW_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });
});
