process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { count, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  createRenewalPayment: vi.fn<() => Promise<unknown>>(),
  getPayment: vi.fn<() => Promise<unknown>>(),
  createRefund: vi.fn<() => Promise<unknown>>(),
  getRefund: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...provider };
});

import type { ProviderPayment } from "../../app/lib/billing/gateway.server";
import { formatAmountMinor } from "../../app/lib/utils/money";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PaymentsSchema = typeof import("../../app/lib/db/payments-schema");
type InvoicesSchema = typeof import("../../app/lib/db/invoices-schema");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");
type Online = typeof import("../../app/lib/payments/online.server");
type Payments = typeof import("../../app/lib/payments/payments.server");
type Entitlements = typeof import("../../app/lib/billing/entitlement.server");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let estimatesSchema: EstimatesSchema;
let paymentsSchema: PaymentsSchema;
let invoicesSchema: InvoicesSchema;
let notificationsSchema: NotificationsSchema;
let online: Online;
let payments: Payments;
let entitlements: Entitlements;

const day = (iso: string) => new Date(iso + "T00:00:00.000Z");

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createEstimate(options: {
  userId?: string;
  status?: string;
  totalMinor?: number;
}): Promise<string> {
  const id = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId ?? "user-a",
    title: "Ремонт кухни",
    number: "12/2026",
    status: options.status ?? "sent",
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  if (options.totalMinor !== undefined) {
    const sectionId = randomUUID();

    await db.insert(estimatesSchema.estimateSection).values({
      id: sectionId,
      estimateId: id,
      title: "Работы",
      position: 0,
    });
    await db.insert(estimatesSchema.estimateItem).values({
      id: randomUUID(),
      sectionId,
      name: "Работа",
      unit: "шт.",
      quantityMilli: 1_000,
      unitPriceMinor: options.totalMinor,
      position: 0,
    });
  }

  return id;
}

async function createStage(estimateId: string, amountMinor = 400_000) {
  const added = await payments.addMilestone("user-a", estimateId, {
    kind: "advance",
    amountMinor,
    dueDate: day("2030-02-01"),
    status: "planned",
  });

  if (!added.ok) throw new Error("milestone not created");

  return added.id;
}

function providerPayment(
  amountMinor: number,
  overrides: Partial<ProviderPayment> = {},
): ProviderPayment {
  return {
    id: "provider-payment-1",
    status: "pending",
    paid: false,
    test: false,
    amount: { value: formatAmountMinor(amountMinor), currency: "RUB" },
    confirmationUrl: "https://pay.test/checkout",
    paymentMethod: null,
    cancellation: null,
    createdAt: null,
    ...overrides,
  };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  paymentsSchema = await import("../../app/lib/db/payments-schema");
  invoicesSchema = await import("../../app/lib/db/invoices-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  online = await import("../../app/lib/payments/online.server");
  payments = await import("../../app/lib/payments/payments.server");
  entitlements = await import("../../app/lib/billing/entitlement.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  vi.clearAllMocks();
  await db.delete(paymentsSchema.estimatePaymentRefund);
  await db.delete(paymentsSchema.estimatePayment);
  await db.delete(paymentsSchema.estimatePaymentMilestone);
  await db.delete(invoicesSchema.invoice);
  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

async function settledPayment(amountMinor = 400_000) {
  const estimateId = await createEstimate({ totalMinor: 1_000_000 });
  const milestoneId = await createStage(estimateId, 400_000);

  provider.createInitialPayment.mockResolvedValueOnce(
    providerPayment(amountMinor, { id: "pay-1" }),
  );
  const started = await online.startOnlinePayment({
    userId: "user-a",
    estimateId,
    milestoneId,
    amountMinor,
    method: "card",
    payerEmail: "client@example.com",
    returnUrl: "http://localhost/s/token",
  });

  if (!started.ok) throw new Error("payment not started");

  await online.applyEstimateOnlinePayment(
    started.paymentId,
    providerPayment(amountMinor, {
      id: "pay-1",
      status: "succeeded",
      paid: true,
      confirmationUrl: null,
    }),
  );

  return { estimateId, milestoneId, paymentId: started.paymentId };
}

describe("starting an online payment", () => {
  it("charges a server-rebuilt amount and leaves the subscription entitlement alone", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });
    const milestoneId = await createStage(estimateId);
    const before = await entitlements.getEntitlements("user-a");

    provider.createInitialPayment.mockResolvedValue(
      providerPayment(300_000, { id: "pay-1" }),
    );

    const result = await online.startOnlinePayment({
      userId: "user-a",
      estimateId,
      milestoneId,
      amountMinor: 300_000,
      method: "card",
      payerEmail: "client@example.com",
      returnUrl: "http://localhost/s/token",
    });

    expect(result).toMatchObject({
      ok: true,
      status: "pending",
      confirmationUrl: "https://pay.test/checkout",
    });

    const [row] = await payments.listPayments("user-a", estimateId);

    expect(row).toMatchObject({
      amountMinor: 300_000,
      milestoneId,
      method: "online",
      status: "pending",
      provider: "yookassa",
      providerPaymentId: "pay-1",
      payerEmail: "client@example.com",
    });

    expect(provider.createInitialPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amountMinor: 300_000,
        currency: "RUB",
        returnUrl: "http://localhost/s/token",
        savePaymentMethod: false,
        paymentMethodType: "bank_card",
        idempotencyKey: "estimate-payment:" + row?.id,
        metadata: {
          purpose: "estimate",
          estimateId,
          estimatePaymentId: row?.id,
          milestoneId,
        },
      }),
    );

    expect(await entitlements.getEntitlements("user-a")).toEqual(before);
    expect(
      await db.select({ value: count() }).from(billingSchema.subscription),
    ).toEqual([{ value: 0 }]);
    expect(
      await db.select({ value: count() }).from(billingSchema.payment),
    ).toEqual([{ value: 0 }]);
  });

  it("refuses a tampered amount and a stage of another estimate", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });
    const milestoneId = await createStage(estimateId, 400_000);
    const foreign = await createEstimate({
      userId: "user-b",
      totalMinor: 100_000,
    });

    expect(
      await online.startOnlinePayment({
        userId: "user-a",
        estimateId,
        milestoneId,
        amountMinor: 500_000,
        method: "card",
        payerEmail: null,
        returnUrl: "http://localhost/s/token",
      }),
    ).toMatchObject({ ok: false, reason: "amount", remainingMinor: 400_000 });

    expect(
      await online.startOnlinePayment({
        userId: "user-a",
        estimateId: foreign,
        milestoneId,
        amountMinor: 10_000,
        method: "card",
        payerEmail: null,
        returnUrl: "http://localhost/s/token",
      }),
    ).toEqual({ ok: false, reason: "not_found" });

    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    expect(await payments.listPayments("user-a", estimateId)).toEqual([]);
  });

  it("refuses a stage that is already fully paid", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });
    const milestoneId = await createStage(estimateId, 400_000);

    await payments.addPayment("user-a", estimateId, {
      amountMinor: 400_000,
      paidAt: day("2026-01-10"),
      method: "transfer",
      comment: "",
      allowOverpayment: false,
    });

    expect(
      await online.startOnlinePayment({
        userId: "user-a",
        estimateId,
        milestoneId,
        amountMinor: null,
        method: "sbp",
        payerEmail: null,
        returnUrl: "http://localhost/s/token",
      }),
    ).toEqual({ ok: false, reason: "milestone_not_payable" });
  });
});

describe("applying a provider payment", () => {
  it("settles once, notifies once and closes the stage after the second part", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });
    const milestoneId = await createStage(estimateId, 400_000);

    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment(300_000, { id: "pay-1" }),
    );
    const first = await online.startOnlinePayment({
      userId: "user-a",
      estimateId,
      milestoneId,
      amountMinor: 300_000,
      method: "card",
      payerEmail: null,
      returnUrl: "http://localhost/s/token",
    });

    if (!first.ok) throw new Error("first payment not started");

    const now = new Date("2026-01-15T12:00:00.000Z");
    const applied = await online.applyEstimateOnlinePayment(
      first.paymentId,
      providerPayment(300_000, {
        id: "pay-1",
        status: "succeeded",
        paid: true,
        confirmationUrl: null,
      }),
      now,
    );

    expect(applied).toMatchObject({ status: "succeeded", newlySettled: true });

    // A repeat webhook is not a second receipt and does not notify again.
    expect(
      await online.applyEstimateOnlinePayment(
        first.paymentId,
        providerPayment(300_000, {
          id: "pay-1",
          status: "succeeded",
          paid: true,
          confirmationUrl: null,
        }),
        now,
      ),
    ).toMatchObject({ status: "succeeded", newlySettled: false });

    expect(await payments.listPayments("user-a", estimateId)).toHaveLength(1);
    expect(
      await db
        .select({ value: count() })
        .from(notificationsSchema.notificationEvent),
    ).toEqual([{ value: 1 }]);

    const money = await payments.getEstimateMoney("user-a", estimateId);

    expect(money?.summary).toMatchObject({
      receivedMinor: 300_000,
      remainingDebtMinor: 700_000,
    });
    expect(money?.allocations[0]).toMatchObject({
      id: milestoneId,
      allocatedMinor: 300_000,
      remainingMinor: 100_000,
      status: "partial",
    });

    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment(100_000, { id: "pay-2" }),
    );
    const second = await online.startOnlinePayment({
      userId: "user-a",
      estimateId,
      milestoneId,
      amountMinor: null,
      method: "sbp",
      payerEmail: null,
      returnUrl: "http://localhost/s/token",
    });

    if (!second.ok) throw new Error("second payment not started");

    expect(second.status).toBe("pending");
    expect(provider.createInitialPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({
        amountMinor: 100_000,
        paymentMethodType: "sbp",
      }),
    );

    await online.applyEstimateOnlinePayment(
      second.paymentId,
      providerPayment(100_000, {
        id: "pay-2",
        status: "succeeded",
        paid: true,
        confirmationUrl: null,
      }),
      now,
    );

    expect(
      (await payments.getEstimateMoney("user-a", estimateId))?.allocations[0],
    ).toMatchObject({
      allocatedMinor: 400_000,
      remainingMinor: 0,
      status: "paid",
    });
  });

  it("does not apply a provider payment for a different amount", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });
    const milestoneId = await createStage(estimateId, 400_000);

    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment(100_000, { id: "pay-1" }),
    );
    const started = await online.startOnlinePayment({
      userId: "user-a",
      estimateId,
      milestoneId,
      amountMinor: 100_000,
      method: "card",
      payerEmail: null,
      returnUrl: "http://localhost/s/token",
    });

    if (!started.ok) throw new Error("payment not started");

    expect(
      await online.applyEstimateOnlinePayment(
        started.paymentId,
        providerPayment(999_000, {
          id: "pay-1",
          status: "succeeded",
          paid: true,
          confirmationUrl: null,
        }),
      ),
    ).toEqual({
      status: "mismatch",
      paymentId: started.paymentId,
      reason: "amount",
    });

    expect(
      (await payments.getEstimateMoney("user-a", estimateId))?.summary
        .receivedMinor,
    ).toBe(0);
  });

  it("marks an issued invoice paid when the received money covers it", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });
    const milestoneId = await createStage(estimateId, 400_000);
    const invoiceId = randomUUID();

    await db.insert(invoicesSchema.invoice).values({
      id: invoiceId,
      userId: "user-a",
      estimateId,
      number: "СЧ-2026-0001",
      documentDate: new Date(),
      amountMinor: 300_000,
      purpose: "Оплата по смете",
      status: "issued",
      snapshot: "{}",
    });

    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment(300_000, { id: "pay-1" }),
    );
    const started = await online.startOnlinePayment({
      userId: "user-a",
      estimateId,
      milestoneId,
      amountMinor: 300_000,
      method: "card",
      payerEmail: null,
      returnUrl: "http://localhost/s/token",
    });

    if (!started.ok) throw new Error("payment not started");

    await online.applyEstimateOnlinePayment(
      started.paymentId,
      providerPayment(300_000, {
        id: "pay-1",
        status: "succeeded",
        paid: true,
        confirmationUrl: null,
      }),
    );

    const [row] = await db
      .select({ status: invoicesSchema.invoice.status })
      .from(invoicesSchema.invoice)
      .where(eq(invoicesSchema.invoice.id, invoiceId));

    expect(row?.status).toBe("paid");
  });
});

describe("refunds", () => {
  it("returns part of a charge and leaves the rest received", async () => {
    const { estimateId, paymentId } = await settledPayment(400_000);

    provider.createRefund.mockResolvedValueOnce({
      id: "refund-1",
      status: "succeeded",
      amount: { value: "1500.00", currency: "RUB" },
      createdAt: null,
    });

    const result = await online.requestEstimatePaymentRefund({
      userId: "user-a",
      estimateId,
      paymentId,
      amountMinor: 150_000,
    });

    expect(result).toMatchObject({ ok: true, status: "succeeded" });

    const money = await payments.getEstimateMoney("user-a", estimateId);
    const [payment] = money?.payments ?? [];

    expect(payment).toMatchObject({
      amountMinor: 400_000,
      refundedMinor: 150_000,
      status: "succeeded",
    });
    expect(money?.summary).toMatchObject({
      receivedMinor: 250_000,
      remainingDebtMinor: 750_000,
    });

    const [refundRow] = await online.listEstimateRefunds("user-a", estimateId);

    // A duplicate provider notification is not a second refund.
    await online.applyEstimatePaymentRefund(refundRow?.id ?? "", {
      id: "refund-1",
      status: "succeeded",
      amount: { value: "1500.00", currency: "RUB" },
      createdAt: null,
    });

    expect(
      (await payments.getEstimateMoney("user-a", estimateId))?.payments[0]
        ?.refundedMinor,
    ).toBe(150_000);
  });

  it("moves the receipt to refunded when the whole charge is returned", async () => {
    const { estimateId, paymentId } = await settledPayment(400_000);

    provider.createRefund.mockResolvedValueOnce({
      id: "refund-1",
      status: "succeeded",
      amount: { value: "4000.00", currency: "RUB" },
      createdAt: null,
    });

    await online.requestEstimatePaymentRefund({
      userId: "user-a",
      estimateId,
      paymentId,
      amountMinor: 400_000,
    });

    const money = await payments.getEstimateMoney("user-a", estimateId);

    expect(money?.payments[0]).toMatchObject({
      status: "refunded",
      refundedMinor: 400_000,
    });
    expect(money?.summary.receivedMinor).toBe(0);
    expect(money?.summary.remainingDebtMinor).toBe(1_000_000);
  });

  it("refuses more than the unrefunded remainder and a foreign payment", async () => {
    const { estimateId, paymentId } = await settledPayment(400_000);

    expect(
      await online.requestEstimatePaymentRefund({
        userId: "user-a",
        estimateId,
        paymentId,
        amountMinor: 500_000,
      }),
    ).toMatchObject({ ok: false, reason: "amount", refundableMinor: 400_000 });

    expect(
      await online.requestEstimatePaymentRefund({
        userId: "user-b",
        estimateId,
        paymentId,
        amountMinor: null,
      }),
    ).toEqual({ ok: false, reason: "not_found" });

    expect(provider.createRefund).not.toHaveBeenCalled();
  });

  it("does not allow deleting an online receipt", async () => {
    const { estimateId, paymentId } = await settledPayment(100_000);

    expect(await payments.deletePayment("user-a", estimateId, paymentId)).toBe(
      false,
    );
    expect(await payments.listPayments("user-a", estimateId)).toHaveLength(1);
  });
});
