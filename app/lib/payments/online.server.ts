import { randomUUID } from "node:crypto";

import { and, desc, eq, lt, sql } from "drizzle-orm";

import { appLink } from "../auth/urls";
import { billingConfig } from "../billing/config.server";
import {
  createInitialPayment,
  createRefund,
  getPayment,
  GatewayError,
  type ProviderPayment,
  type ProviderRefund,
} from "../billing/gateway.server";
import {
  estimatePaymentReceipt,
  estimateRefundReceipt,
  logReceiptDecision,
  receiptBlockedMessage,
  receiptPhase,
} from "../billing/receipts.server";
import { db } from "../db/db.server";
import { estimate } from "../db/estimates-schema";
import { invoice } from "../db/invoices-schema";
import {
  estimatePayment,
  estimatePaymentMilestone,
  estimatePaymentRefund,
} from "../db/payments-schema";
import { emitNotification } from "../notifications/outbox.server";
import { formatRub, parseAmountMinor } from "../utils/money";
import {
  canPayEstimate,
  ESTIMATE_PAYMENT_CURRENCY,
  ESTIMATE_PAYMENT_PROVIDER,
  estimatePaymentStatusFromProvider,
  estimateRefundIdempotencyKey,
  milestoneRemainingMinor,
  onlinePaymentIdempotencyKey,
  paymentMethodLabel,
  paymentPurposeText,
  paymentReceiptDescription,
  providerPaymentMethodType,
  refundPurposeText,
  type PublicPaymentMethod,
} from "./online";
import { listMilestones, listPayments } from "./payments.server";
import { allocatePayments, milestoneKindLabel } from "./schedule";

/**
 * The customer's online payment and its refund.
 *
 * This is deliberately a second payment scenario beside subscription billing:
 * the payer is the contractor's customer, the money belongs to an estimate,
 * and nothing here reads or writes a subscription, a plan or an entitlement.
 * The provider, the fiscal receipt builder and the webhook delivery path are
 * shared with billing, which is what keeps refunds and cheques in one loop.
 *
 * A payment row is written before the provider is called, so an idempotency
 * key exists even when the answer is lost. The provider's own payment id is
 * stored on that row and the partial unique index makes a repeated webhook a
 * no-op: a second row for the same charge cannot exist.
 */

export type EstimatePaymentRow = typeof estimatePayment.$inferSelect;
export type EstimateRefundRow = typeof estimatePaymentRefund.$inferSelect;

export type StartOnlinePaymentInput = {
  userId: string;
  estimateId: string;
  milestoneId: string;
  /** Null means the whole remaining amount of the stage. */
  amountMinor: number | null;
  method: PublicPaymentMethod;
  payerEmail: string | null;
  /** Same-origin page the provider sends the browser back to. */
  returnUrl: string;
  now?: Date;
};

export type StartOnlinePaymentResult =
  | {
      ok: true;
      paymentId: string;
      confirmationUrl: string | null;
      status: string;
    }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "status" }
  | { ok: false; reason: "milestone_not_payable" }
  | {
      ok: false;
      reason: "amount";
      remainingMinor: number;
      error: string;
    }
  | { ok: false; reason: "receipt"; error: string }
  | { ok: false; reason: "provider"; error: string };

function safeAmount(value: unknown, name: string): number {
  const amount = Number(value ?? 0);

  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error(name + " is outside the safe integer range.");
  }

  return amount;
}

export async function getEstimatePaymentForUser(
  userId: string,
  estimateId: string,
  paymentId: string,
): Promise<EstimatePaymentRow | null> {
  const [row] = await db
    .select()
    .from(estimatePayment)
    .where(
      and(
        eq(estimatePayment.id, paymentId),
        eq(estimatePayment.estimateId, estimateId),
        eq(estimatePayment.userId, userId),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function getEstimatePaymentByProviderId(
  providerPaymentId: string,
): Promise<EstimatePaymentRow | null> {
  const [row] = await db
    .select()
    .from(estimatePayment)
    .where(eq(estimatePayment.providerPaymentId, providerPaymentId))
    .limit(1);

  return row ?? null;
}

export async function getEstimateRefundByProviderRefundId(
  providerRefundId: string,
): Promise<EstimateRefundRow | null> {
  const [row] = await db
    .select()
    .from(estimatePaymentRefund)
    .where(eq(estimatePaymentRefund.providerRefundId, providerRefundId))
    .limit(1);

  return row ?? null;
}

/** Refunds of one estimate, newest first, for the owner's panel. */
export async function listEstimateRefunds(
  userId: string,
  estimateId: string,
): Promise<EstimateRefundRow[]> {
  return db
    .select()
    .from(estimatePaymentRefund)
    .where(
      and(
        eq(estimatePaymentRefund.userId, userId),
        eq(estimatePaymentRefund.estimateId, estimateId),
      ),
    )
    .orderBy(desc(estimatePaymentRefund.createdAt));
}

/**
 * A browser that never came back left a pending attempt forever: the stage
 * stayed reserved and the page hid the pay button. YooKassa does not confirm
 * an abandoned redirect, so after half an hour the attempt stops reserving
 * money. A late provider confirmation still flips the row to succeeded in
 * applyEstimateOnlinePayment; the row is not deleted.
 */
export const ONLINE_PAYMENT_RESERVATION_MS = 30 * 60 * 1000;

export async function expireStaleOnlinePayments(
  userId: string,
  estimateId: string,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - ONLINE_PAYMENT_RESERVATION_MS);
  const result = await db
    .update(estimatePayment)
    .set({ status: "failed" })
    .where(
      and(
        eq(estimatePayment.userId, userId),
        eq(estimatePayment.estimateId, estimateId),
        eq(estimatePayment.method, "online"),
        eq(estimatePayment.status, "pending"),
        lt(estimatePayment.createdAt, cutoff),
      ),
    )
    .run();

  return result.changes;
}

/** The pending online attempt reserved against one stage, before it settles. */
async function reservedMinor(
  userId: string,
  estimateId: string,
  milestoneId: string,
): Promise<number> {
  const [row] = await db
    .select({
      value: sql<number>`coalesce(sum(${estimatePayment.amountMinor}), 0)`,
    })
    .from(estimatePayment)
    .where(
      and(
        eq(estimatePayment.userId, userId),
        eq(estimatePayment.estimateId, estimateId),
        eq(estimatePayment.milestoneId, milestoneId),
        eq(estimatePayment.method, "online"),
        eq(estimatePayment.status, "pending"),
      ),
    );

  return safeAmount(row?.value, "Reserved amount");
}

/**
 * Open one provider payment for one stage. Every figure is rebuilt from the
 * database: the stage must belong to the estimate, the amount cannot exceed
 * what is still unpaid, and a pending attempt reserves its part so a double
 * submit cannot open a second full-stage charge.
 */
export async function startOnlinePayment(
  input: StartOnlinePaymentInput,
): Promise<StartOnlinePaymentResult> {
  const now = input.now ?? new Date();
  const [detail] = await db
    .select({
      id: estimate.id,
      title: estimate.title,
      number: estimate.number,
      status: estimate.status,
    })
    .from(estimate)
    .where(
      and(eq(estimate.id, input.estimateId), eq(estimate.userId, input.userId)),
    )
    .limit(1);

  if (!detail) return { ok: false, reason: "not_found" };
  if (!canPayEstimate(detail.status)) return { ok: false, reason: "status" };

  const [milestone] = await db
    .select()
    .from(estimatePaymentMilestone)
    .where(
      and(
        eq(estimatePaymentMilestone.id, input.milestoneId),
        eq(estimatePaymentMilestone.estimateId, input.estimateId),
        eq(estimatePaymentMilestone.userId, input.userId),
      ),
    )
    .limit(1);

  if (!milestone) return { ok: false, reason: "not_found" };

  await expireStaleOnlinePayments(input.userId, input.estimateId);

  if (milestone.status === "canceled") {
    return { ok: false, reason: "milestone_not_payable" };
  }

  const [milestones, payments, reserved] = await Promise.all([
    listMilestones(input.userId, input.estimateId),
    listPayments(input.userId, input.estimateId),
    reservedMinor(input.userId, input.estimateId, input.milestoneId),
  ]);
  const allocation = allocatePayments(milestones, payments, now).find(
    (entry) => entry.id === input.milestoneId,
  );
  const remainingMinor = milestoneRemainingMinor({
    amountMinor: milestone.amountMinor,
    allocatedMinor: allocation?.allocatedMinor ?? 0,
    reservedMinor: reserved,
  });

  if (remainingMinor <= 0) {
    return { ok: false, reason: "milestone_not_payable" };
  }

  if (
    input.amountMinor !== null &&
    (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0)
  ) {
    return {
      ok: false,
      reason: "amount",
      remainingMinor,
      error: "Укажите сумму больше нуля.",
    };
  }

  const amountMinor = input.amountMinor ?? remainingMinor;

  if (amountMinor <= 0) {
    return {
      ok: false,
      reason: "amount",
      remainingMinor,
      error: "Укажите сумму больше нуля.",
    };
  }

  if (amountMinor > remainingMinor) {
    return {
      ok: false,
      reason: "amount",
      remainingMinor,
      error:
        "Можно оплатить не больше остатка этапа: " +
        formatRub(remainingMinor) +
        ".",
    };
  }

  const purpose = paymentPurposeText({
    estimateTitle: detail.title,
    estimateNumber: detail.number,
    milestoneLabel: milestoneKindLabel(milestone.kind),
  });
  const config = billingConfig();
  const receipt = estimatePaymentReceipt({
    amountMinor,
    currency: ESTIMATE_PAYMENT_CURRENCY,
    customerEmail: input.payerEmail,
    description: paymentReceiptDescription(purpose),
    config,
  });

  logReceiptDecision({
    flow: "estimate-payment",
    from: receiptPhase("none", config.fiscalMode),
    decision: receipt,
  });

  if (receipt.kind === "blocked") {
    return {
      ok: false,
      reason: "receipt",
      error: receiptBlockedMessage(receipt.reason),
    };
  }

  const paymentId = randomUUID();

  db.transaction((tx) => {
    tx.insert(estimatePayment)
      .values({
        id: paymentId,
        userId: input.userId,
        estimateId: input.estimateId,
        milestoneId: input.milestoneId,
        amountMinor,
        paidAt: now,
        method: "online",
        status: "pending",
        provider: ESTIMATE_PAYMENT_PROVIDER,
        payerEmail: input.payerEmail,
        comment: purpose,
      })
      .run();
  });

  let providerPayment: ProviderPayment;

  try {
    providerPayment = await createInitialPayment({
      amountMinor,
      currency: ESTIMATE_PAYMENT_CURRENCY,
      description: purpose,
      idempotencyKey: onlinePaymentIdempotencyKey(paymentId),
      returnUrl: input.returnUrl,
      // The contractor's customer is not a recurring payer: never store a
      // method and never ask the provider to make the charge reusable.
      savePaymentMethod: false,
      paymentMethodType: providerPaymentMethodType(input.method),
      metadata: {
        purpose: "estimate",
        estimateId: input.estimateId,
        estimatePaymentId: paymentId,
        milestoneId: input.milestoneId,
      },
      receipt: receipt.kind === "receipt" ? receipt.receipt : undefined,
    });
  } catch (error) {
    await db
      .update(estimatePayment)
      .set({ status: "failed" })
      .where(eq(estimatePayment.id, paymentId));

    return {
      ok: false,
      reason: "provider",
      error:
        error instanceof GatewayError && error.code === "not_configured"
          ? "Оплата ещё не настроена. Свяжитесь с исполнителем."
          : "Платёжный сервис не ответил. Попробуйте ещё раз через минуту.",
    };
  }

  await applyEstimateOnlinePayment(paymentId, providerPayment, now);

  const stored = await getEstimatePaymentForUser(
    input.userId,
    input.estimateId,
    paymentId,
  );

  return {
    ok: true,
    paymentId,
    confirmationUrl: providerPayment.confirmationUrl,
    status: stored?.status ?? "pending",
  };
}

export type ApplyEstimateOnlinePaymentOutcome =
  | { status: "succeeded"; paymentId: string; newlySettled: boolean }
  | { status: "pending"; paymentId: string }
  | { status: "failed"; paymentId: string }
  | { status: "mismatch"; paymentId: string; reason: "amount" | "provider" }
  | { status: "not_found"; paymentId: string };

/** Mark every issued invoice the received money now covers as paid. */
async function settleInvoices(
  userId: string,
  estimateId: string,
): Promise<void> {
  const [receivedRow] = await db
    .select({
      value: sql<number>`coalesce(sum(case when ${estimatePayment.status} = 'succeeded' then max(0, ${estimatePayment.amountMinor} - ${estimatePayment.refundedMinor}) else 0 end), 0)`,
    })
    .from(estimatePayment)
    .where(
      and(
        eq(estimatePayment.userId, userId),
        eq(estimatePayment.estimateId, estimateId),
      ),
    );
  const receivedMinor = safeAmount(receivedRow?.value, "Received amount");
  const issued = await db
    .select({ id: invoice.id, amountMinor: invoice.amountMinor })
    .from(invoice)
    .where(
      and(
        eq(invoice.userId, userId),
        eq(invoice.estimateId, estimateId),
        eq(invoice.status, "issued"),
      ),
    );
  const covered = issued.filter((row) => receivedMinor >= row.amountMinor);

  for (const row of covered) {
    await db
      .update(invoice)
      .set({ status: "paid" })
      .where(and(eq(invoice.id, row.id), eq(invoice.status, "issued")));
  }
}

/**
 * Apply the provider's copy of one payment. The provider object is
 * authoritative; a duplicate webhook, a page refresh and a retry all land
 * here and settle at most once. The amount must match the attempt we opened,
 * so a notification about a different charge can never pay this estimate.
 */
export async function applyEstimateOnlinePayment(
  paymentId: string,
  providerPayment: ProviderPayment,
  now: Date = new Date(),
): Promise<ApplyEstimateOnlinePaymentOutcome> {
  const [row] = await db
    .select()
    .from(estimatePayment)
    .where(eq(estimatePayment.id, paymentId))
    .limit(1);

  if (!row) return { status: "not_found", paymentId };

  return applyRow(row, providerPayment, now);
}

async function applyRow(
  row: EstimatePaymentRow,
  providerPayment: ProviderPayment,
  now: Date,
): Promise<ApplyEstimateOnlinePaymentOutcome> {
  if (
    row.providerPaymentId !== null &&
    row.providerPaymentId !== providerPayment.id
  ) {
    return { status: "mismatch", paymentId: row.id, reason: "provider" };
  }

  const providerAmount = parseAmountMinor(providerPayment.amount.value);

  if (providerAmount !== row.amountMinor) {
    return { status: "mismatch", paymentId: row.id, reason: "amount" };
  }

  const next = estimatePaymentStatusFromProvider(
    providerPayment.status,
    providerPayment.paid,
  );

  // A late or repeated notification must not move a settled or refunded row
  // backwards. Only the first transition to "succeeded" does the work below.
  if (row.status === "succeeded" || row.status === "refunded") {
    if (row.providerPaymentId === null) {
      await db
        .update(estimatePayment)
        .set({ providerPaymentId: providerPayment.id })
        .where(eq(estimatePayment.id, row.id));
    }

    return { status: "succeeded", paymentId: row.id, newlySettled: false };
  }

  await db
    .update(estimatePayment)
    .set({
      providerPaymentId: providerPayment.id,
      status: next,
      paidAt: next === "succeeded" ? now : row.paidAt,
    })
    .where(eq(estimatePayment.id, row.id));

  if (next === "failed") {
    return { status: "failed", paymentId: row.id };
  }

  if (next === "pending") {
    return { status: "pending", paymentId: row.id };
  }

  await settleInvoices(row.userId, row.estimateId);

  const [detail] = await db
    .select({ title: estimate.title })
    .from(estimate)
    .where(eq(estimate.id, row.estimateId))
    .limit(1);

  try {
    await emitNotification({
      userId: row.userId,
      eventType: "payment.received",
      objectId: "payment:" + row.id,
      payload: {
        amountLabel: formatRub(row.amountMinor),
        estimateTitle: detail?.title,
        estimateUrl: appLink("/estimates/" + row.estimateId),
        methodLabel: paymentMethodLabel(row.method),
        occurredAt: now.toISOString(),
      },
    });
  } catch {
    // The money is already recorded; a notification is a courtesy.
  }

  return { status: "succeeded", paymentId: row.id, newlySettled: true };
}

/**
 * Re-read a pending attempt from the provider when the customer comes back.
 * A webhook is the primary path; this closes the gap where the browser lands
 * before the notification and the page would otherwise stay "pending".
 */
export async function refreshEstimateOnlinePayment(
  userId: string,
  estimateId: string,
  paymentId: string,
  now: Date = new Date(),
): Promise<EstimatePaymentRow | null> {
  const row = await getEstimatePaymentForUser(userId, estimateId, paymentId);

  if (!row) return null;
  if (row.status !== "pending" || row.providerPaymentId === null) return row;

  try {
    const providerPayment = await getPayment(row.providerPaymentId);

    await applyEstimateOnlinePayment(row.id, providerPayment, now);
  } catch {
    // The page still renders the stored status; the webhook remains the owner
    // of the final transition.
  }

  return getEstimatePaymentForUser(userId, estimateId, paymentId);
}

export type RequestEstimateRefundResult =
  | { ok: true; refundId: string; status: string }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "not_refundable" }
  | {
      ok: false;
      reason: "amount";
      refundableMinor: number;
      error: string;
    }
  | { ok: false; reason: "receipt"; error: string }
  | { ok: false; reason: "provider"; error: string };

function refundedOrPendingMinor(rows: readonly EstimateRefundRow[]): number {
  return rows
    .filter((row) => row.status === "pending" || row.status === "succeeded")
    .reduce((total, row) => total + row.amountMinor, 0);
}

/**
 * Return money through the same provider loop as a subscription refund: the
 * row is written first with a stable key, the provider is called, and the
 * answer is applied idempotently. A partial refund keeps the receipt
 * "succeeded" and only the returned part stops counting; a full one also
 * flips its status to "refunded".
 */
export async function requestEstimatePaymentRefund(input: {
  userId: string;
  estimateId: string;
  paymentId: string;
  /** Null means the whole unrefunded remainder. */
  amountMinor: number | null;
  reason?: string;
  now?: Date;
}): Promise<RequestEstimateRefundResult> {
  const now = input.now ?? new Date();
  const payment = await getEstimatePaymentForUser(
    input.userId,
    input.estimateId,
    input.paymentId,
  );

  if (!payment) return { ok: false, reason: "not_found" };

  if (
    payment.method !== "online" ||
    payment.providerPaymentId === null ||
    payment.status !== "succeeded"
  ) {
    return { ok: false, reason: "not_refundable" };
  }

  const existing = await db
    .select()
    .from(estimatePaymentRefund)
    .where(eq(estimatePaymentRefund.paymentId, payment.id));
  const refundableMinor = Math.max(
    0,
    payment.amountMinor - refundedOrPendingMinor(existing),
  );

  if (refundableMinor <= 0) return { ok: false, reason: "not_refundable" };

  if (
    input.amountMinor !== null &&
    (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0)
  ) {
    return {
      ok: false,
      reason: "amount",
      refundableMinor,
      error: "Укажите сумму возврата больше нуля.",
    };
  }

  const amountMinor = input.amountMinor ?? refundableMinor;

  if (amountMinor <= 0) {
    return {
      ok: false,
      reason: "amount",
      refundableMinor,
      error: "Укажите сумму возврата больше нуля.",
    };
  }

  if (amountMinor > refundableMinor) {
    return {
      ok: false,
      reason: "amount",
      refundableMinor,
      error: "Вернуть можно не больше " + formatRub(refundableMinor) + ".",
    };
  }

  const description = refundPurposeText({
    estimateTitle: (await estimateTitle(payment.estimateId)) ?? "Смета",
    estimateNumber: await estimateNumber(payment.estimateId),
    amountLabel: formatRub(amountMinor),
  });
  const config = billingConfig();
  const receipt = estimateRefundReceipt({
    amountMinor,
    currency: ESTIMATE_PAYMENT_CURRENCY,
    customerEmail: payment.payerEmail,
    description,
    config,
  });

  logReceiptDecision({
    flow: "estimate-refund",
    from: receiptPhase("none", config.fiscalMode),
    decision: receipt,
  });

  if (receipt.kind === "blocked") {
    return {
      ok: false,
      reason: "receipt",
      error: receiptBlockedMessage(receipt.reason),
    };
  }

  const refundId = randomUUID();
  const idempotencyKey = estimateRefundIdempotencyKey(refundId);

  db.transaction((tx) => {
    tx.insert(estimatePaymentRefund)
      .values({
        id: refundId,
        userId: input.userId,
        estimateId: input.estimateId,
        paymentId: payment.id,
        amountMinor,
        status: "pending",
        idempotencyKey,
        reason: input.reason?.trim().slice(0, 500) ?? "",
      })
      .run();
  });

  let providerRefund: ProviderRefund;

  try {
    providerRefund = await createRefund({
      providerPaymentId: payment.providerPaymentId,
      amountMinor,
      currency: ESTIMATE_PAYMENT_CURRENCY,
      idempotencyKey,
      description,
      receipt: receipt.kind === "receipt" ? receipt.receipt : undefined,
    });
  } catch {
    await db
      .update(estimatePaymentRefund)
      .set({ status: "failed", completedAt: now })
      .where(eq(estimatePaymentRefund.id, refundId));

    return {
      ok: false,
      reason: "provider",
      error: "Платёжный сервис не принял возврат. Попробуйте ещё раз.",
    };
  }

  const applied = await applyEstimatePaymentRefund(
    refundId,
    providerRefund,
    now,
  );

  return applied.status === "not_found"
    ? { ok: false, reason: "not_found" }
    : { ok: true, refundId, status: applied.status };
}

async function estimateTitle(estimateId: string): Promise<string | null> {
  const [row] = await db
    .select({ title: estimate.title })
    .from(estimate)
    .where(eq(estimate.id, estimateId))
    .limit(1);

  return row?.title ?? null;
}

async function estimateNumber(estimateId: string): Promise<string | null> {
  const [row] = await db
    .select({ number: estimate.number })
    .from(estimate)
    .where(eq(estimate.id, estimateId))
    .limit(1);

  return row?.number ?? null;
}

export type ApplyEstimateRefundOutcome =
  | { status: "succeeded" | "pending" | "canceled"; refundId: string }
  | {
      status: "mismatch";
      refundId: string;
      reason: "amount" | "provider";
    }
  | { status: "not_found"; refundId: string };

/** Apply the provider's copy of a refund to the estimate's refund row. */
export async function applyEstimatePaymentRefund(
  refundId: string,
  providerRefund: ProviderRefund,
  now: Date = new Date(),
): Promise<ApplyEstimateRefundOutcome> {
  const [row] = await db
    .select()
    .from(estimatePaymentRefund)
    .where(eq(estimatePaymentRefund.id, refundId))
    .limit(1);

  if (!row) return { status: "not_found", refundId };

  if (
    row.providerRefundId !== null &&
    row.providerRefundId !== providerRefund.id
  ) {
    return { status: "mismatch", refundId, reason: "provider" };
  }

  const providerAmount = parseAmountMinor(providerRefund.amount.value);

  if (providerAmount !== row.amountMinor) {
    return { status: "mismatch", refundId, reason: "amount" };
  }

  if (row.status === "succeeded") {
    return { status: "succeeded", refundId };
  }

  const next: "succeeded" | "pending" | "canceled" =
    providerRefund.status === "succeeded"
      ? "succeeded"
      : providerRefund.status === "canceled"
        ? "canceled"
        : "pending";

  db.transaction((tx) => {
    tx.update(estimatePaymentRefund)
      .set({
        providerRefundId: providerRefund.id,
        status: next,
        completedAt: next === "pending" ? null : now,
        updatedAt: now,
      })
      .where(eq(estimatePaymentRefund.id, refundId))
      .run();

    if (next !== "succeeded") return;

    const succeeded = tx
      .select({ amountMinor: estimatePaymentRefund.amountMinor })
      .from(estimatePaymentRefund)
      .where(
        and(
          eq(estimatePaymentRefund.paymentId, row.paymentId),
          eq(estimatePaymentRefund.status, "succeeded"),
        ),
      )
      .all();
    const refundedMinor = succeeded.reduce(
      (total, entry) => total + entry.amountMinor,
      0,
    );
    const [payment] = tx
      .select({ amountMinor: estimatePayment.amountMinor })
      .from(estimatePayment)
      .where(eq(estimatePayment.id, row.paymentId))
      .limit(1)
      .all();

    if (!payment) return;

    tx.update(estimatePayment)
      .set({
        refundedMinor,
        status: refundedMinor >= payment.amountMinor ? "refunded" : "succeeded",
      })
      .where(eq(estimatePayment.id, row.paymentId))
      .run();
  });

  return { status: next, refundId };
}
