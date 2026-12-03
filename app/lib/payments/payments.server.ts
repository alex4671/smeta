import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, sql } from "drizzle-orm";

import { isOpenEstimateStatus } from "../clients/clients";
import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import {
  estimatePayment,
  estimatePaymentMilestone,
} from "../db/payments-schema";
import {
  findEstimateTotal,
  type EstimateTotalRow,
  listEstimateTotals,
} from "../estimates/estimate-totals.server";
import { estimateTotalSql } from "../estimates/total-sql";
import {
  allocatePayments,
  summarizeSchedule,
  type AllocatedMilestone,
  type MilestoneInput,
  type PaymentInput,
  type PaymentScheduleSummary,
} from "./schedule";

/**
 * Persistence and ownership for estimate payment schedules.
 *
 * Every write is scoped to the owner, so a foreign estimate and a missing one
 * give the same 404. A manual payment is checked and inserted in one
 * transaction: the remaining amount is read inside it, so two concurrent
 * submissions cannot both slip past the overpayment guard.
 */

export type MilestoneRow = typeof estimatePaymentMilestone.$inferSelect;
export type PaymentRow = typeof estimatePayment.$inferSelect;

export type EstimateMoney = {
  totalMinor: number;
  milestones: MilestoneRow[];
  payments: PaymentRow[];
  allocations: AllocatedMilestone[];
  summary: PaymentScheduleSummary;
};

function safeAmount(value: unknown, name: string): number {
  const amount = Number(value ?? 0);

  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error(name + " is outside the safe integer range.");
  }

  return amount;
}

function safeSum(values: readonly number[], name: string): number {
  let total = 0n;

  for (const value of values) {
    total += BigInt(safeAmount(value, name));
  }

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(name + " is outside the safe integer range.");
  }

  return Number(total);
}

export async function listMilestones(
  userId: string,
  estimateId: string,
): Promise<MilestoneRow[]> {
  return db
    .select()
    .from(estimatePaymentMilestone)
    .where(
      and(
        eq(estimatePaymentMilestone.userId, userId),
        eq(estimatePaymentMilestone.estimateId, estimateId),
      ),
    )
    .orderBy(
      asc(estimatePaymentMilestone.dueDate),
      asc(estimatePaymentMilestone.position),
      asc(estimatePaymentMilestone.id),
    );
}

export async function listPayments(
  userId: string,
  estimateId: string,
): Promise<PaymentRow[]> {
  return db
    .select()
    .from(estimatePayment)
    .where(
      and(
        eq(estimatePayment.userId, userId),
        eq(estimatePayment.estimateId, estimateId),
      ),
    )
    .orderBy(desc(estimatePayment.paidAt), desc(estimatePayment.createdAt));
}

/**
 * Settled money per estimate, in one grouped read. The client and object
 * cards subtract this map from their open estimate totals instead of loading
 * every payment row.
 */
export async function listPaymentTotalsByEstimate(
  userId: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      estimateId: estimatePayment.estimateId,
      receivedMinor: sql<number>`coalesce(sum(case when ${estimatePayment.status} = 'succeeded' then max(0, ${estimatePayment.amountMinor} - ${estimatePayment.refundedMinor}) else 0 end), 0)`,
    })
    .from(estimatePayment)
    .where(eq(estimatePayment.userId, userId))
    .groupBy(estimatePayment.estimateId);
  const totals = new Map<string, number>();

  for (const row of rows) {
    totals.set(
      row.estimateId,
      safeAmount(row.receivedMinor, "Received amount"),
    );
  }

  return totals;
}

export async function getEstimateMoney(
  userId: string,
  estimateId: string,
): Promise<EstimateMoney | null> {
  const totalMinor = await findEstimateTotal(userId, estimateId);

  if (totalMinor === null) return null;

  const [milestones, payments] = await Promise.all([
    listMilestones(userId, estimateId),
    listPayments(userId, estimateId),
  ]);
  const today = new Date();
  const allocations = allocatePayments(milestones, payments, today);
  const summary = summarizeSchedule({
    totalMinor,
    milestones,
    payments,
    today,
  });

  return { totalMinor, milestones, payments, allocations, summary };
}

export type AddMilestoneResult =
  | { ok: true; id: string }
  | { ok: false; reason: "not_found" };

export async function addMilestone(
  userId: string,
  estimateId: string,
  input: MilestoneInput,
): Promise<AddMilestoneResult> {
  let outcome: AddMilestoneResult = { ok: false, reason: "not_found" };

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    const [last] = tx
      .select({
        position: sql<number>`coalesce(max(${estimatePaymentMilestone.position}), -1)`,
      })
      .from(estimatePaymentMilestone)
      .where(eq(estimatePaymentMilestone.estimateId, estimateId))
      .all();
    const id = randomUUID();

    tx.insert(estimatePaymentMilestone)
      .values({
        id,
        userId,
        estimateId,
        kind: input.kind,
        amountMinor: input.amountMinor,
        dueDate: input.dueDate,
        status: input.status,
        position: Number(last?.position ?? -1) + 1,
      })
      .run();

    outcome = { ok: true, id };
  });

  return outcome;
}

export type SaveMilestoneResult =
  | { ok: true }
  | { ok: false; reason: "not_found" };

export async function updateMilestone(
  userId: string,
  estimateId: string,
  milestoneId: string,
  input: MilestoneInput,
): Promise<SaveMilestoneResult> {
  let outcome: SaveMilestoneResult = { ok: false, reason: "not_found" };

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    const [milestone] = tx
      .select({ id: estimatePaymentMilestone.id })
      .from(estimatePaymentMilestone)
      .where(
        and(
          eq(estimatePaymentMilestone.id, milestoneId),
          eq(estimatePaymentMilestone.estimateId, estimateId),
        ),
      )
      .limit(1)
      .all();

    if (!milestone) return;

    tx.update(estimatePaymentMilestone)
      .set({
        kind: input.kind,
        amountMinor: input.amountMinor,
        dueDate: input.dueDate,
        status: input.status,
      })
      .where(eq(estimatePaymentMilestone.id, milestoneId))
      .run();

    outcome = { ok: true };
  });

  return outcome;
}

export async function deleteMilestone(
  userId: string,
  estimateId: string,
  milestoneId: string,
): Promise<boolean> {
  let deleted = false;

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    const result = tx
      .delete(estimatePaymentMilestone)
      .where(
        and(
          eq(estimatePaymentMilestone.id, milestoneId),
          eq(estimatePaymentMilestone.estimateId, estimateId),
        ),
      )
      .run();

    deleted = result.changes > 0;
  });

  return deleted;
}

export type AddPaymentResult =
  | { ok: true; id: string }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "overpayment"; remainingMinor: number };

/**
 * The manual payment: one transaction reads the estimate total and the money
 * already received, applies the overpayment guard and inserts the row. A
 * refused payment writes nothing.
 */
export async function addPayment(
  userId: string,
  estimateId: string,
  input: PaymentInput,
): Promise<AddPaymentResult> {
  let outcome: AddPaymentResult = { ok: false, reason: "not_found" };

  db.transaction((tx) => {
    const [row] = tx
      .select({ totalMinor: estimateTotalSql })
      .from(estimate)
      .leftJoin(estimateSection, eq(estimateSection.estimateId, estimate.id))
      .leftJoin(estimateItem, eq(estimateItem.sectionId, estimateSection.id))
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .groupBy(estimate.id)
      .limit(1)
      .all();

    if (!row) return;

    const totalMinor = safeAmount(row.totalMinor, "Estimate total");
    const [receivedRow] = tx
      .select({
        receivedMinor: sql<number>`coalesce(sum(case when ${estimatePayment.status} = 'succeeded' then max(0, ${estimatePayment.amountMinor} - ${estimatePayment.refundedMinor}) else 0 end), 0)`,
      })
      .from(estimatePayment)
      .where(
        and(
          eq(estimatePayment.userId, userId),
          eq(estimatePayment.estimateId, estimateId),
        ),
      )
      .all();
    const receivedMinor = safeAmount(
      receivedRow?.receivedMinor,
      "Received amount",
    );
    const remainingMinor = Math.max(0, totalMinor - receivedMinor);

    if (input.amountMinor > remainingMinor && !input.allowOverpayment) {
      outcome = { ok: false, reason: "overpayment", remainingMinor };
      return;
    }

    const id = randomUUID();

    tx.insert(estimatePayment)
      .values({
        id,
        userId,
        estimateId,
        amountMinor: input.amountMinor,
        paidAt: input.paidAt,
        method: input.method,
        status: "succeeded",
        comment: input.comment,
      })
      .run();

    outcome = { ok: true, id };
  });

  return outcome;
}

export async function deletePayment(
  userId: string,
  estimateId: string,
  paymentId: string,
): Promise<boolean> {
  let deleted = false;

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    const [payment] = tx
      .select({
        method: estimatePayment.method,
        providerPaymentId: estimatePayment.providerPaymentId,
      })
      .from(estimatePayment)
      .where(
        and(
          eq(estimatePayment.id, paymentId),
          eq(estimatePayment.estimateId, estimateId),
          eq(estimatePayment.userId, userId),
        ),
      )
      .limit(1)
      .all();

    // An online charge exists at the provider; deleting our row would hide
    // real money and leave the books unable to refund it. The owner returns it
    // through the refund path instead.
    if (!payment || payment.method === "online" || payment.providerPaymentId) {
      return;
    }

    const result = tx
      .delete(estimatePayment)
      .where(
        and(
          eq(estimatePayment.id, paymentId),
          eq(estimatePayment.estimateId, estimateId),
          eq(estimatePayment.userId, userId),
        ),
      )
      .run();

    deleted = result.changes > 0;
  });

  return deleted;
}

export type MoneyOverviewGroup = {
  objectId: string | null;
  objectName: string;
  estimateCount: number;
  receivedMinor: number;
  expectedMinor: number;
  overdueMinor: number;
  remainingDebtMinor: number;
};

export type MoneyOverview = {
  totals: Omit<MoneyOverviewGroup, "objectId" | "objectName"> & {
    overpaymentMinor: number;
  };
  groups: MoneyOverviewGroup[];
};

type MutableGroup = MoneyOverviewGroup;

function emptyGroup(objectId: string | null, objectName: string): MutableGroup {
  return {
    objectId,
    objectName,
    estimateCount: 0,
    receivedMinor: 0,
    expectedMinor: 0,
    overdueMinor: 0,
    remainingDebtMinor: 0,
  };
}

function groupByEstimate<T extends { estimateId: string }>(
  rows: readonly T[],
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();

  for (const row of rows) {
    const list = grouped.get(row.estimateId) ?? [];

    list.push(row);
    grouped.set(row.estimateId, list);
  }

  return grouped;
}

/**
 * The dashboard across objects. Received is shown for every estimate, while
 * expected, overdue and debt only count estimates that are still open to the
 * customer; a draft plan and a completed job do not inflate the live picture.
 */
export async function getMoneyOverview(userId: string): Promise<MoneyOverview> {
  const [estimates, milestones, payments] = await Promise.all([
    listEstimateTotals(userId),
    db
      .select()
      .from(estimatePaymentMilestone)
      .where(eq(estimatePaymentMilestone.userId, userId)),
    db.select().from(estimatePayment).where(eq(estimatePayment.userId, userId)),
  ]);
  const milestonesByEstimate = groupByEstimate<MilestoneRow>(milestones);
  const paymentsByEstimate = groupByEstimate<PaymentRow>(payments);
  const today = new Date();
  const groups = new Map<string, MutableGroup>();
  let overpaymentMinor = 0;

  for (const row of estimates as readonly EstimateTotalRow[]) {
    const schedule = summarizeSchedule({
      totalMinor: row.totalMinor,
      milestones: milestonesByEstimate.get(row.id) ?? [],
      payments: paymentsByEstimate.get(row.id) ?? [],
      today,
    });
    const objectId = row.objectId;
    const key = objectId ?? "__none__";
    const group =
      groups.get(key) ??
      emptyGroup(
        objectId,
        row.objectName ?? (objectId ? "Объект" : "Без объекта"),
      );

    group.estimateCount += 1;
    group.receivedMinor += schedule.receivedMinor;
    overpaymentMinor += schedule.overpaymentMinor;

    if (isOpenEstimateStatus(row.status)) {
      group.expectedMinor += schedule.expectedMinor;
      group.overdueMinor += schedule.overdueMinor;
      group.remainingDebtMinor += schedule.remainingDebtMinor;
    }

    groups.set(key, group);
  }

  const list = [...groups.values()];

  // The spread above built a new array, so an in-place sort is local.
  // oxlint-disable-next-line unicorn/no-array-sort
  list.sort((left, right) => {
    if (left.remainingDebtMinor !== right.remainingDebtMinor) {
      return right.remainingDebtMinor - left.remainingDebtMinor;
    }

    if (left.objectName !== right.objectName) {
      return left.objectName < right.objectName ? -1 : 1;
    }

    return 0;
  });

  return {
    totals: {
      estimateCount: safeSum(
        list.map((group) => group.estimateCount),
        "Estimate count",
      ),
      receivedMinor: safeSum(
        list.map((group) => group.receivedMinor),
        "Received amount",
      ),
      expectedMinor: safeSum(
        list.map((group) => group.expectedMinor),
        "Expected amount",
      ),
      overdueMinor: safeSum(
        list.map((group) => group.overdueMinor),
        "Overdue amount",
      ),
      remainingDebtMinor: safeSum(
        list.map((group) => group.remainingDebtMinor),
        "Debt amount",
      ),
      overpaymentMinor: safeAmount(overpaymentMinor, "Overpayment amount"),
    },
    groups: list,
  };
}
