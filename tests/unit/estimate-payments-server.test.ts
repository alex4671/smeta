process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ClientsSchema = typeof import("../../app/lib/db/clients-schema");
type PaymentsSchema = typeof import("../../app/lib/db/payments-schema");
type Payments = typeof import("../../app/lib/payments/payments.server");
type Clients = typeof import("../../app/lib/clients/clients.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let clientsSchema: ClientsSchema;
let paymentsSchema: PaymentsSchema;
let payments: Payments;
let clients: Clients;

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
  clientId?: string | null;
  objectId?: string | null;
  objectName?: string | null;
}): Promise<string> {
  const id = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId ?? "user-a",
    title: "Смета",
    status: options.status ?? "draft",
    clientId: options.clientId ?? null,
    objectId: options.objectId ?? null,
    objectName: options.objectName ?? null,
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

async function createClient(
  userId = "user-a",
  name = "Иван Петров",
): Promise<string> {
  return (
    await clients.createClient(userId, {
      name,
      phone: null,
      note: "",
      nextAction: "",
    })
  ).id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  clientsSchema = await import("../../app/lib/db/clients-schema");
  paymentsSchema = await import("../../app/lib/db/payments-schema");
  payments = await import("../../app/lib/payments/payments.server");
  clients = await import("../../app/lib/clients/clients.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(paymentsSchema.estimatePayment);
  await db.delete(paymentsSchema.estimatePaymentMilestone);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(clientsSchema.siteObject);
  await db.delete(clientsSchema.client);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("milestones", () => {
  it("adds, edits and deletes an owned milestone", async () => {
    const estimateId = await createEstimate({
      status: "sent",
      totalMinor: 100_000,
    });
    const added = await payments.addMilestone("user-a", estimateId, {
      kind: "advance",
      amountMinor: 50_000,
      dueDate: day("2026-01-15"),
      status: "planned",
    });

    expect(added).toMatchObject({ ok: true });

    const [milestone] = await payments.listMilestones("user-a", estimateId);

    expect(milestone).toMatchObject({
      kind: "advance",
      amountMinor: 50_000,
      status: "planned",
    });

    const milestoneId = added.ok ? added.id : "";

    expect(
      await payments.updateMilestone("user-a", estimateId, milestoneId, {
        kind: "final",
        amountMinor: 60_000,
        dueDate: day("2026-02-01"),
        status: "canceled",
      }),
    ).toEqual({ ok: true });

    expect(
      (await payments.listMilestones("user-a", estimateId))[0],
    ).toMatchObject({
      kind: "final",
      amountMinor: 60_000,
      status: "canceled",
    });

    expect(
      await payments.deleteMilestone("user-a", estimateId, milestoneId),
    ).toBe(true);
    expect(await payments.listMilestones("user-a", estimateId)).toEqual([]);
  });

  it("keeps another user's estimate and milestone out of reach", async () => {
    const foreign = await createEstimate({
      userId: "user-b",
      status: "sent",
      totalMinor: 100_000,
    });

    expect(
      await payments.addMilestone("user-a", foreign, {
        kind: "advance",
        amountMinor: 10_000,
        dueDate: day("2026-01-15"),
        status: "planned",
      }),
    ).toEqual({ ok: false, reason: "not_found" });

    const own = await createEstimate({ status: "sent", totalMinor: 100_000 });
    const added = await payments.addMilestone("user-a", own, {
      kind: "advance",
      amountMinor: 10_000,
      dueDate: day("2026-01-15"),
      status: "planned",
    });
    const id = added.ok ? added.id : "";

    expect(
      await payments.updateMilestone("user-b", own, id, {
        kind: "stage",
        amountMinor: 10_000,
        dueDate: day("2026-01-15"),
        status: "planned",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await payments.deleteMilestone("user-b", own, id)).toBe(false);
  });
});

describe("manual payments", () => {
  it("records a payment in one transaction and updates the derived view", async () => {
    const estimateId = await createEstimate({
      status: "sent",
      totalMinor: 1_000_000,
    });

    const added = await payments.addPayment("user-a", estimateId, {
      amountMinor: 600_000,
      paidAt: day("2026-01-10"),
      method: "transfer",
      comment: "Первый перевод",
      allowOverpayment: false,
    });

    expect(added).toMatchObject({ ok: true });

    const money = await payments.getEstimateMoney("user-a", estimateId);

    expect(money?.summary).toMatchObject({
      receivedMinor: 600_000,
      remainingDebtMinor: 400_000,
      overpaymentMinor: 0,
    });
    expect(money?.payments[0]).toMatchObject({
      amountMinor: 600_000,
      method: "transfer",
      status: "succeeded",
      comment: "Первый перевод",
    });
  });

  it("refuses to exceed the remaining amount without the explicit flag", async () => {
    const estimateId = await createEstimate({
      status: "sent",
      totalMinor: 1_000_000,
    });

    await payments.addPayment("user-a", estimateId, {
      amountMinor: 600_000,
      paidAt: day("2026-01-10"),
      method: "cash",
      comment: "",
      allowOverpayment: false,
    });

    expect(
      await payments.addPayment("user-a", estimateId, {
        amountMinor: 500_000,
        paidAt: day("2026-01-11"),
        method: "cash",
        comment: "",
        allowOverpayment: false,
      }),
    ).toEqual({ ok: false, reason: "overpayment", remainingMinor: 400_000 });

    expect(await payments.listPayments("user-a", estimateId)).toHaveLength(1);

    expect(
      await payments.addPayment("user-a", estimateId, {
        amountMinor: 500_000,
        paidAt: day("2026-01-12"),
        method: "cash",
        comment: "Переплата по договорённости",
        allowOverpayment: true,
      }),
    ).toMatchObject({ ok: true });

    expect(
      (await payments.getEstimateMoney("user-a", estimateId))?.summary,
    ).toMatchObject({
      receivedMinor: 1_100_000,
      remainingDebtMinor: 0,
      overpaymentMinor: 100_000,
    });
  });

  it("derives overdue milestones from their date and deletes a payment", async () => {
    const estimateId = await createEstimate({
      status: "sent",
      totalMinor: 1_000_000,
    });

    await payments.addMilestone("user-a", estimateId, {
      kind: "advance",
      amountMinor: 500_000,
      dueDate: day("2020-01-01"),
      status: "planned",
    });

    const added = await payments.addPayment("user-a", estimateId, {
      amountMinor: 100_000,
      paidAt: day("2025-12-01"),
      method: "other",
      comment: "",
      allowOverpayment: false,
    });
    const money = await payments.getEstimateMoney("user-a", estimateId);

    expect(money?.allocations[0]).toMatchObject({
      status: "overdue",
      allocatedMinor: 100_000,
      remainingMinor: 400_000,
    });
    expect(money?.summary.overdueMinor).toBe(400_000);

    const paymentId = added.ok ? added.id : "";

    expect(await payments.deletePayment("user-a", estimateId, paymentId)).toBe(
      true,
    );
    expect(await payments.listPayments("user-a", estimateId)).toEqual([]);
  });

  it("refuses a payment on another user's estimate", async () => {
    const foreign = await createEstimate({
      userId: "user-b",
      status: "sent",
      totalMinor: 100_000,
    });

    expect(
      await payments.addPayment("user-a", foreign, {
        amountMinor: 10_000,
        paidAt: day("2026-01-10"),
        method: "transfer",
        comment: "",
        allowOverpayment: false,
      }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  it("keeps a provider reference unique for the online path", async () => {
    const estimateId = await createEstimate({
      status: "sent",
      totalMinor: 100_000,
    });
    const base = {
      userId: "user-a",
      estimateId,
      amountMinor: 10_000,
      paidAt: day("2026-01-10"),
      method: "online",
      provider: "yookassa",
      providerPaymentId: "pay-1",
    };

    await db
      .insert(paymentsSchema.estimatePayment)
      .values({ id: randomUUID(), ...base })
      .run();

    expect(() =>
      db
        .insert(paymentsSchema.estimatePayment)
        .values({ id: randomUUID(), ...base })
        .run(),
    ).toThrow(/UNIQUE constraint failed/);

    // Manual rows have no provider id, so the partial index never blocks them.
    await db
      .insert(paymentsSchema.estimatePayment)
      .values({
        id: randomUUID(),
        userId: "user-a",
        estimateId,
        amountMinor: 20_000,
        paidAt: day("2026-01-11"),
        method: "cash",
      })
      .run();
    await db
      .insert(paymentsSchema.estimatePayment)
      .values({
        id: randomUUID(),
        userId: "user-a",
        estimateId,
        amountMinor: 20_000,
        paidAt: day("2026-01-12"),
        method: "cash",
      })
      .run();
  });
});

describe("debt integration", () => {
  it("reduces the client debt by payments on open estimates only", async () => {
    const clientId = await createClient();
    const open = await createEstimate({
      status: "sent",
      totalMinor: 1_000_000,
      clientId,
    });
    await createEstimate({
      status: "completed",
      totalMinor: 500_000,
      clientId,
    });

    await payments.addPayment("user-a", open, {
      amountMinor: 300_000,
      paidAt: day("2026-01-10"),
      method: "transfer",
      comment: "",
      allowOverpayment: false,
    });

    expect(await clients.getClientCard("user-a", clientId)).toMatchObject({
      openCount: 1,
      debtMinor: 700_000,
    });
  });

  it("groups received, expected, overdue and debt by object", async () => {
    const created = await clients.createObject("user-a", {
      name: "Квартира",
      address: null,
      clientId: null,
      note: "",
    });
    const objectId = created.ok ? created.id : "";
    const estimateId = await createEstimate({
      status: "sent",
      totalMinor: 1_000_000,
      objectId,
      objectName: "Квартира",
    });

    await payments.addMilestone("user-a", estimateId, {
      kind: "advance",
      amountMinor: 400_000,
      dueDate: day("2020-01-01"),
      status: "planned",
    });
    await payments.addMilestone("user-a", estimateId, {
      kind: "final",
      amountMinor: 600_000,
      dueDate: day("2030-01-01"),
      status: "planned",
    });
    await payments.addPayment("user-a", estimateId, {
      amountMinor: 100_000,
      paidAt: day("2025-12-01"),
      method: "transfer",
      comment: "",
      allowOverpayment: false,
    });

    const overview = await payments.getMoneyOverview("user-a");

    expect(overview.totals).toMatchObject({
      receivedMinor: 100_000,
      overdueMinor: 300_000,
      expectedMinor: 600_000,
      remainingDebtMinor: 900_000,
      estimateCount: 1,
    });
    expect(overview.groups).toMatchObject([
      {
        objectId,
        objectName: "Квартира",
        receivedMinor: 100_000,
        overdueMinor: 300_000,
        expectedMinor: 600_000,
        remainingDebtMinor: 900_000,
      },
    ]);
  });
});
