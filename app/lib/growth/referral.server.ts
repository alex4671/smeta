import { randomBytes, randomUUID } from "node:crypto";

import { and, count, eq, gt, sql } from "drizzle-orm";

import { subscription } from "../db/billing-schema";
import { referral, referralCode } from "../db/growth-schema";
import { db } from "../db/db.server";
import {
  REFERRAL_REWARD_DAYS,
  REFERRAL_REWARD_WINDOW_MS,
  normalizeReferralCode,
  referralRewardDecision,
  type ReferralRewardDecision,
} from "./referral";

/**
 * The persistence side of referrals.
 *
 * A code is generated once per account and read back forever, so a shared link
 * never changes. A signup records one pending row per referee; the unique index
 * is the "one referral per account" rule. The reward is decided only when the
 * referee's first payment succeeds, using the card evidence we actually hold,
 * and is paid as thirty bonus days on the referrer's paid period.
 *
 * If the referrer has no paid period at qualification time the row stays
 * `qualified`; `payPendingReferralRewards` runs after their own successful
 * checkout, so the days are not lost. Every payout is idempotent: the status
 * change and the period extension happen in one synchronous transaction.
 */

export type ReferralRow = typeof referral.$inferSelect;
export type ReferralCodeRow = typeof referralCode.$inferSelect;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function newCode(length = 8): string {
  const bytes = randomBytes(length);
  let code = "";

  for (const byte of bytes) {
    code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }

  return code;
}

/**
 * The account's stable code. A collision is vanishingly unlikely, but the
 * unique index is the authority: a generated code that is already taken is
 * retried rather than handed out twice.
 */
export async function getOrCreateReferralCode(
  userId: string,
): Promise<ReferralCodeRow> {
  const [existing] = await db
    .select()
    .from(referralCode)
    .where(eq(referralCode.userId, userId))
    .limit(1);

  if (existing) return existing;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const row: ReferralCodeRow = {
        id: randomUUID(),
        userId,
        code: newCode(),
        createdAt: new Date(),
      };

      await db.insert(referralCode).values(row);

      return row;
    } catch (error) {
      const [raced] = await db
        .select()
        .from(referralCode)
        .where(eq(referralCode.userId, userId))
        .limit(1);

      if (raced) return raced;

      const message = error instanceof Error ? error.message : "";

      if (!/unique|constraint/i.test(message)) throw error;
    }
  }

  throw new Error("Не удалось создать реферальный код.");
}

export type RecordReferralOutcome =
  | { kind: "recorded"; referral: ReferralRow }
  | { kind: "duplicate" }
  | { kind: "self" }
  | { kind: "unknown_code" };

/**
 * Record a signup that arrived through a link. An unknown code is ignored: a
 * broken link must never block the account the visitor is trying to create.
 */
export async function recordReferral({
  refereeUserId,
  code,
  ipAddress = null,
  userAgent = null,
  now = new Date(),
}: {
  refereeUserId: string;
  code: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  now?: Date;
}): Promise<RecordReferralOutcome> {
  const normalized = normalizeReferralCode(code);

  if (!normalized) return { kind: "unknown_code" };

  const [owner] = await db
    .select()
    .from(referralCode)
    .where(eq(referralCode.code, normalized))
    .limit(1);

  if (!owner) return { kind: "unknown_code" };
  if (owner.userId === refereeUserId) return { kind: "self" };

  const [already] = await db
    .select()
    .from(referral)
    .where(eq(referral.refereeUserId, refereeUserId))
    .limit(1);

  if (already) return { kind: "duplicate" };

  const row: ReferralRow = {
    id: randomUUID(),
    referrerUserId: owner.userId,
    refereeUserId,
    code: normalized,
    status: "pending",
    signupIp: ipAddress,
    signupUserAgent: userAgent,
    qualifyingPaymentId: null,
    qualifyingPaymentMethodId: null,
    rewardDays: null,
    rewardedAt: null,
    rewardSubscriptionId: null,
    rejectionReason: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db.insert(referral).values(row);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";

    if (/unique|constraint/i.test(message)) return { kind: "duplicate" };

    throw error;
  }

  return { kind: "recorded", referral: row };
}

/** Rewards earned by a referrer inside the rolling window. */
async function rewardsInWindow(
  referrerUserId: string,
  now: Date,
): Promise<number> {
  const since = new Date(now.getTime() - REFERRAL_REWARD_WINDOW_MS);

  const [row] = await db
    .select({ value: count() })
    .from(referral)
    .where(
      and(
        eq(referral.referrerUserId, referrerUserId),
        eq(referral.status, "rewarded"),
        gt(referral.rewardedAt, since),
      ),
    );

  return row?.value ?? 0;
}

function rejectionReason(
  decision: Extract<ReferralRewardDecision, { reward: false }>,
): string {
  return decision.reason;
}

/**
 * The referee paid for the first time. Claim the pending row, apply the abuse
 * checks and either reject it or move it to `qualified` and try to pay.
 *
 * The claim is a conditional update on `pending`, so a webhook replay, the
 * return page and the sweep can all call this and only one transitions it.
 */
export async function qualifyReferral({
  refereeUserId,
  paymentId,
  paymentMethodId,
  now = new Date(),
}: {
  refereeUserId: string;
  paymentId: string;
  paymentMethodId: string | null;
  now?: Date;
}): Promise<ReferralRow | null> {
  const [pending] = await db
    .select()
    .from(referral)
    .where(
      and(
        eq(referral.refereeUserId, refereeUserId),
        eq(referral.status, "pending"),
      ),
    )
    .limit(1);

  if (!pending) return null;

  const [referrerSubscription] = await db
    .select({ paymentMethodId: subscription.paymentMethodId })
    .from(subscription)
    .where(eq(subscription.userId, pending.referrerUserId))
    .limit(1);

  const decision = referralRewardDecision({
    referrerUserId: pending.referrerUserId,
    refereeUserId,
    refereePaymentMethodId: paymentMethodId,
    referrerPaymentMethodId: referrerSubscription?.paymentMethodId ?? null,
    rewardsInWindow: await rewardsInWindow(pending.referrerUserId, now),
  });

  if (!decision.reward) {
    await db
      .update(referral)
      .set({
        status: "rejected",
        qualifyingPaymentId: paymentId,
        qualifyingPaymentMethodId: paymentMethodId,
        rejectionReason: rejectionReason(decision),
        updatedAt: now,
      })
      .where(and(eq(referral.id, pending.id), eq(referral.status, "pending")));

    return null;
  }

  const claimed = await db
    .update(referral)
    .set({
      status: "qualified",
      qualifyingPaymentId: paymentId,
      qualifyingPaymentMethodId: paymentMethodId,
      rewardDays: decision.days,
      updatedAt: now,
    })
    .where(and(eq(referral.id, pending.id), eq(referral.status, "pending")))
    .run();

  if (claimed.changes !== 1) return null;

  await payQualifiedReferral(pending.id, now);

  const [updated] = await db
    .select()
    .from(referral)
    .where(eq(referral.id, pending.id))
    .limit(1);

  return updated ?? null;
}

/**
 * Pay a qualified reward if the referrer has a paid period to extend. The
 * status check and the period update share one transaction, so a repeated
 * call cannot add the bonus twice.
 */
export async function payQualifiedReferral(
  referralId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return db.transaction((tx) => {
    const [row] = tx
      .select()
      .from(referral)
      .where(eq(referral.id, referralId))
      .limit(1)
      .all();

    if (!row || row.status !== "qualified") return false;

    const [paid] = tx
      .select()
      .from(subscription)
      .where(eq(subscription.userId, row.referrerUserId))
      .limit(1)
      .all();

    const payable =
      paid !== undefined &&
      (paid.status === "active" || paid.status === "past_due") &&
      paid.currentPeriodEnd !== null;

    if (!payable) return false;

    const days = row.rewardDays ?? REFERRAL_REWARD_DAYS;
    const base = Math.max(paid.currentPeriodEnd!.getTime(), now.getTime());
    const newEnd = new Date(base + days * 24 * 60 * 60 * 1000);

    tx.update(subscription)
      .set({ currentPeriodEnd: newEnd, updatedAt: now })
      .where(eq(subscription.id, paid.id))
      .run();

    tx.update(referral)
      .set({
        status: "rewarded",
        rewardedAt: now,
        rewardDays: days,
        rewardSubscriptionId: paid.id,
        updatedAt: now,
      })
      .where(and(eq(referral.id, row.id), eq(referral.status, "qualified")))
      .run();

    return true;
  });
}

/**
 * A referrer has just started paying. Pay every reward that was waiting for a
 * period to extend. Best-effort by design: a failure is a support task, not a
 * reason to fail the subscription the payer just bought.
 */
export async function payPendingReferralRewards(
  referrerUserId: string,
  now: Date = new Date(),
): Promise<number> {
  const waiting = await db
    .select({ id: referral.id })
    .from(referral)
    .where(
      and(
        eq(referral.referrerUserId, referrerUserId),
        eq(referral.status, "qualified"),
      ),
    );

  let paid = 0;

  for (const row of waiting) {
    if (await payQualifiedReferral(row.id, now)) paid += 1;
  }

  return paid;
}

export type ReferralSummary = {
  code: string;
  invited: number;
  pending: number;
  qualified: number;
  rewarded: number;
  rejected: number;
  rewardDays: number;
};

/** The account page's read model: the link, the counts and the days earned. */
export async function referralSummary(
  userId: string,
): Promise<ReferralSummary> {
  const codeRow = await getOrCreateReferralCode(userId);

  const [totals] = await db
    .select({
      invited: count(),
      rewarded: sql<number>`sum(case when ${referral.status} = 'rewarded' then 1 else 0 end)`,
      pending: sql<number>`sum(case when ${referral.status} = 'pending' then 1 else 0 end)`,
      qualified: sql<number>`sum(case when ${referral.status} = 'qualified' then 1 else 0 end)`,
      rejected: sql<number>`sum(case when ${referral.status} = 'rejected' then 1 else 0 end)`,
      rewardDays: sql<number>`coalesce(sum(case when ${referral.status} = 'rewarded' then ${referral.rewardDays} else 0 end), 0)`,
    })
    .from(referral)
    .where(eq(referral.referrerUserId, userId));

  return {
    code: codeRow.code,
    invited: Number(totals?.invited ?? 0),
    pending: Number(totals?.pending ?? 0),
    qualified: Number(totals?.qualified ?? 0),
    rewarded: Number(totals?.rewarded ?? 0),
    rejected: Number(totals?.rejected ?? 0),
    rewardDays: Number(totals?.rewardDays ?? 0),
  };
}

/** Every referral this account made, for the invite page's history. */
export async function listReferrals(userId: string) {
  return db
    .select({
      id: referral.id,
      status: referral.status,
      createdAt: referral.createdAt,
      rewardedAt: referral.rewardedAt,
      rewardDays: referral.rewardDays,
    })
    .from(referral)
    .where(eq(referral.referrerUserId, userId))
    .orderBy(sql`${referral.createdAt} desc`);
}

/**
 * The internal-only helper the tests and an ops script can use to see how many
 * rewards a referrer already earned; it is not rendered anywhere public.
 */
export async function rewardCountInWindow(
  referrerUserId: string,
  now: Date = new Date(),
): Promise<number> {
  return rewardsInWindow(referrerUserId, now);
}

export { REFERRAL_REWARD_DAYS };
