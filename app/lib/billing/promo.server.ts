import { randomUUID } from "node:crypto";

import { and, count, eq, gt, ne, or } from "drizzle-orm";

import {
  promoCode,
  promoRedemption,
  type PromoRedemptionStatus,
} from "../db/growth-schema";
import { db } from "../db/db.server";
import type { Plan } from "./plans.server";
import {
  PROMO_RESERVATION_TTL_MS,
  normalizePromoCode,
  promoDiscount,
  promoState,
  type PromoPrice,
  type PromoRule,
} from "./promo";
import type { BillingTransaction } from "./subscription.server";

/**
 * The persistence side of promo codes.
 *
 * Validation happens twice on purpose. The checkout asks `resolvePromo` for a
 * human-readable refusal before it creates any row or calls the provider, and
 * the synchronous checkout transaction calls `reservePromo` again, where the
 * usage counts and the reservation are written together. SQLite's single
 * writer makes that second check the real lock: two concurrent checkouts
 * cannot both take the last use.
 *
 * A reservation is evidence from the first write. It counts against the limits
 * while it is reserved (for one day) or applied (for good). A superseded or
 * declined attempt releases it immediately; an abandoned checkout ages out
 * after `PROMO_RESERVATION_TTL_MS`.
 */

export type PromoRow = typeof promoCode.$inferSelect;

export type PromoResolution =
  | {
      ok: true;
      promo: PromoRow;
      code: string;
      price: PromoPrice;
    }
  | { ok: false; error: string };

const PROMO_ERRORS = {
  not_found: "Промокод не найден.",
  inactive: "Промокод недействителен.",
  not_started: "Промокод ещё не действует.",
  expired: "Срок действия промокода истёк.",
  no_discount: "Промокод не уменьшает цену этого тарифа.",
  max_uses: "Лимит использований промокода исчерпан.",
  per_user: "Вы уже использовали этот промокод.",
} as const;

export type PromoCheckoutError = keyof typeof PROMO_ERRORS;

/** The usage counts the policy asks for; exposed for tests and the ops view. */
function activeUsageWhere(
  promoId: string,
  now: Date,
  exemptPaymentId: string | null,
) {
  const reservedAfter = new Date(now.getTime() - PROMO_RESERVATION_TTL_MS);

  return and(
    eq(promoRedemption.promoId, promoId),
    or(
      eq(promoRedemption.status, "applied"),
      and(
        eq(promoRedemption.status, "reserved"),
        gt(promoRedemption.createdAt, reservedAfter),
      ),
    ),
    // A retried submit is asking to reuse its own reservation. Counting it
    // would make a per-user limit of one refuse the very attempt it protects.
    ...(exemptPaymentId
      ? [ne(promoRedemption.paymentId, exemptPaymentId)]
      : []),
  );
}

function usageCounts(
  tx: BillingTransaction | typeof db,
  promoId: string,
  userId: string,
  now: Date,
  exemptPaymentId: string | null,
): { used: number; usedByUser: number } {
  const [used] = tx
    .select({ value: count() })
    .from(promoRedemption)
    .where(activeUsageWhere(promoId, now, exemptPaymentId))
    .all();
  const [byUser] = tx
    .select({ value: count() })
    .from(promoRedemption)
    .where(
      and(
        activeUsageWhere(promoId, now, exemptPaymentId),
        eq(promoRedemption.userId, userId),
      ),
    )
    .all();

  return { used: used?.value ?? 0, usedByUser: byUser?.value ?? 0 };
}

function limitRefusal(
  promo: PromoRow,
  counts: { used: number; usedByUser: number },
): PromoCheckoutError | null {
  if (promo.maxUses !== null && counts.used >= promo.maxUses) {
    return "max_uses";
  }

  if (counts.usedByUser >= promo.perUserLimit) return "per_user";

  return null;
}

/**
 * Resolve a typed code for one plan without writing anything. This is the
 * early refusal the page shows; the transaction re-checks it before the
 * reservation is written.
 */
export async function resolvePromoForCheckout({
  code,
  userId,
  plan,
  now = new Date(),
  dbHandle = db,
  exemptPaymentId = null,
}: {
  code: string;
  userId: string;
  plan: Pick<Plan, "amountMinor" | "currency">;
  now?: Date;
  dbHandle?: typeof db;
  /** A pending payment this submit is retrying; its reservation does not count. */
  exemptPaymentId?: string | null;
}): Promise<PromoResolution> {
  const normalized = normalizePromoCode(code);

  if (!normalized) return { ok: false, error: PROMO_ERRORS.not_found };

  const [promo] = await dbHandle
    .select()
    .from(promoCode)
    .where(eq(promoCode.code, normalized))
    .limit(1);

  if (!promo) return { ok: false, error: PROMO_ERRORS.not_found };

  const state = promoState(promo as PromoRule, now);

  if (state.kind === "inactive") {
    return { ok: false, error: PROMO_ERRORS[state.reason] };
  }

  const price = promoDiscount(promo as PromoRule, plan.amountMinor);

  if (!price) return { ok: false, error: PROMO_ERRORS.no_discount };

  const counts = usageCounts(dbHandle, promo.id, userId, now, exemptPaymentId);
  const refusal = limitRefusal(promo, counts);

  if (refusal) return { ok: false, error: PROMO_ERRORS[refusal] };

  return { ok: true, promo, code: normalized, price };
}

/** Thrown inside the checkout transaction; the route turns it into a 400. */
export class PromoReservationError extends Error {
  constructor(public readonly userMessage: string) {
    super(userMessage);
    this.name = "PromoReservationError";
  }
}

export type ReservePromoInput = {
  promo: PromoRow;
  code: string;
  userId: string;
  paymentId: string;
  price: PromoPrice;
  originalAmountMinor: number;
  currency: string;
  now: Date;
  ipAddress?: string | null;
  userAgent?: string | null;
};

/**
 * Write the reservation in the checkout transaction. The usage counts are read
 * again here, so the early check cannot be raced; a refusal throws and rolls
 * the whole preparation back.
 */
export function reservePromo(
  tx: BillingTransaction,
  input: ReservePromoInput,
): void {
  const counts = usageCounts(tx, input.promo.id, input.userId, input.now, null);
  const refusal = limitRefusal(input.promo, counts);

  if (refusal) throw new PromoReservationError(PROMO_ERRORS[refusal]);

  tx.insert(promoRedemption)
    .values({
      id: randomUUID(),
      promoId: input.promo.id,
      code: input.code,
      userId: input.userId,
      paymentId: input.paymentId,
      status: "reserved",
      originalAmountMinor: input.originalAmountMinor,
      discountMinor: input.price.discountMinor,
      amountMinor: input.price.amountMinor,
      currency: input.currency,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      createdAt: input.now,
      updatedAt: input.now,
      appliedAt: null,
      releasedAt: null,
    })
    .run();
}

function setStatus(
  tx: BillingTransaction | typeof db,
  paymentId: string,
  from: PromoRedemptionStatus,
  to: PromoRedemptionStatus,
  now: Date,
): void {
  tx.update(promoRedemption)
    .set({
      status: to,
      updatedAt: now,
      ...(to === "applied" ? { appliedAt: now } : {}),
      ...(to === "released" ? { releasedAt: now } : {}),
    })
    .where(
      and(
        eq(promoRedemption.paymentId, paymentId),
        eq(promoRedemption.status, from),
      ),
    )
    .run();
}

/** The payment succeeded: the reserved use becomes permanent evidence. */
export async function markPromoApplied(
  paymentId: string,
  now: Date = new Date(),
): Promise<void> {
  setStatus(db, paymentId, "reserved", "applied", now);
}

/** The attempt is dead: give the use back. Idempotent. */
export async function releasePromoForPayment(
  paymentId: string,
  now: Date = new Date(),
): Promise<void> {
  setStatus(db, paymentId, "reserved", "released", now);
}

/** The transaction-local variant used when a pending attempt is replaced. */
export function releasePromoInTransaction(
  tx: BillingTransaction,
  paymentId: string,
  now: Date,
): void {
  setStatus(tx, paymentId, "reserved", "released", now);
}
