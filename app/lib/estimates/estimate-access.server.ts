import { count, eq } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import { estimate } from "../db/estimates-schema";

/**
 * Сколько смет может быть у бесплатного аккаунта одновременно — не больше
 * трёх. Считаются текущие строки, поэтому удалить смету и создать новую
 * можно. Платный тариф не ограничен: лимит приходит из карты возможностей
 * (`limits.estimates`), а не из названия тарифа. Правило живёт на сервере и
 * используется каждым путём создания, чтобы шаблон и копия не обходили лимит.
 */
export const FREE_ESTIMATE_LIMIT = 3;

export type EstimateAccess = {
  pro: boolean;
  limit: number | null;
  used: number;
  canCreate: boolean;
};

/** The user's own estimates, regardless of plan. */
export async function countUserEstimates(userId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(estimate)
    .where(eq(estimate.userId, userId));

  return row?.value ?? 0;
}

/**
 * The one answer the list, the editor and a template action read: may this
 * account create another estimate now? An unlimited tier bypasses the count;
 * a downgraded account with more than three existing estimates keeps them but
 * cannot add.
 *
 * `pro` stays as the historic name of "unlimited"; every value comes from the
 * capability map's `limits.estimates`.
 */
export async function estimateAccess(
  userId: string,
  now: Date = new Date(),
): Promise<EstimateAccess> {
  const [entitlements, used] = await Promise.all([
    getEntitlements(userId, now),
    countUserEstimates(userId),
  ]);
  const limit = entitlements.limits.estimates;

  if (limit === null) {
    return { pro: true, limit: null, used, canCreate: true };
  }

  return {
    pro: false,
    limit,
    used,
    canCreate: used < limit,
  };
}

/** The refusal a creation path turns into the paywall, not into a bare 500. */
export class EstimateLimitError extends Error {
  readonly access: EstimateAccess;

  constructor(access: EstimateAccess) {
    super("Free estimate limit reached.");
    this.name = "EstimateLimitError";
    this.access = access;
  }
}

/**
 * Throws before a row is written when a free account is at the limit. The
 * caller maps the error to a 402 panel; no caller may create first and check
 * afterwards.
 */
export async function assertEstimateCreationAllowed(
  userId: string,
  now: Date = new Date(),
): Promise<EstimateAccess> {
  const access = await estimateAccess(userId, now);

  if (!access.canCreate) throw new EstimateLimitError(access);

  return access;
}

/** The part of the transaction handle the guard reads: owner-scoped rows. */
type CreationTransaction = {
  select: typeof db.select;
};

/**
 * The same rule inside the caller's transaction. The count and the inserts it
 * guards are synchronous, so two creates cannot both read "two rows" and then
 * both write. The plan is resolved before the transaction: it does not change
 * the number of rows and is not worth a second connection.
 */
export function assertEstimateCreationAllowedInTransaction(
  tx: CreationTransaction,
  userId: string,
  limit: number | null,
): EstimateAccess {
  const [row] = tx
    .select({ value: count() })
    .from(estimate)
    .where(eq(estimate.userId, userId))
    .all();
  const used = row?.value ?? 0;
  const access: EstimateAccess =
    limit === null
      ? { pro: true, limit: null, used, canCreate: true }
      : {
          pro: false,
          limit,
          used,
          canCreate: used < limit,
        };

  if (!access.canCreate) throw new EstimateLimitError(access);

  return access;
}
