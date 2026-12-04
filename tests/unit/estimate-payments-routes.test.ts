process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { seedProPlan } from "./plan-fixture";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { action as estimateActionModule } from "../../app/routes/_app.estimates.$id";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PaymentsSchema = typeof import("../../app/lib/db/payments-schema");
type Payments = typeof import("../../app/lib/payments/payments.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let paymentsSchema: PaymentsSchema;
let payments: Payments;

type RouteHandler = (args: unknown) => Promise<unknown>;

const estimateAction = estimateActionModule as unknown as RouteHandler;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

async function runAction(
  fields: Record<string, string>,
  estimateId: string,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    const result = await estimateAction({
      request: new Request("http://localhost/estimates/" + estimateId, {
        method: "POST",
        body: form(fields),
      }),
      params: { id: estimateId },
      context: {},
    });

    return { result };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function statusOf(result: unknown): number {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createEstimate(
  options: {
    userId?: string;
    totalMinor?: number;
  } = {},
): Promise<string> {
  const id = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId ?? "user-a",
    title: "Смета",
    status: "sent",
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

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  paymentsSchema = await import("../../app/lib/db/payments-schema");
  payments = await import("../../app/lib/payments/payments.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(paymentsSchema.estimatePayment);
  await db.delete(paymentsSchema.estimatePaymentMilestone);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedProPlan(db, "user-a");
  await seedUser("user-b");
});

describe("estimate payment schedule actions", () => {
  it("creates, edits and deletes a milestone through the editor", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });

    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "add-milestone",
              kind: "advance",
              amount: "5 000",
              dueDate: "2026-01-15",
              status: "planned",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(200);

    const [milestone] = await payments.listMilestones("user-a", estimateId);

    expect(milestone).toMatchObject({
      kind: "advance",
      amountMinor: 500_000,
    });

    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "save-milestone",
              milestoneId: milestone?.id ?? "",
              kind: "final",
              amount: "6 000",
              dueDate: "2026-02-01",
              status: "planned",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(200);
    expect(
      (await payments.listMilestones("user-a", estimateId))[0],
    ).toMatchObject({ kind: "final", amountMinor: 600_000 });

    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "delete-milestone",
              milestoneId: milestone?.id ?? "",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(200);
    expect(await payments.listMilestones("user-a", estimateId)).toEqual([]);
  });

  it("records a manual payment and refuses an unflagged overpayment", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });

    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "add-payment",
              amount: "6 000",
              paidAt: "2026-01-10",
              method: "transfer",
              comment: "Первый перевод",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(200);

    const over = await runAction(
      {
        intent: "add-payment",
        amount: "5 000",
        paidAt: "2026-01-11",
        method: "cash",
      },
      estimateId,
    );

    expect(statusOf(over.result)).toBe(400);
    expect(String(dataOf(over.result).error)).toContain("Переплата");
    expect(await payments.listPayments("user-a", estimateId)).toHaveLength(1);

    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "add-payment",
              amount: "5 000",
              paidAt: "2026-01-12",
              method: "cash",
              allowOverpayment: "1",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(200);
    expect(
      (await payments.getEstimateMoney("user-a", estimateId))?.summary,
    ).toMatchObject({ receivedMinor: 1_100_000, overpaymentMinor: 100_000 });
  });

  it("deletes a recorded payment", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });
    const added = await payments.addPayment("user-a", estimateId, {
      amountMinor: 100_000,
      paidAt: new Date("2026-01-10T00:00:00.000Z"),
      method: "cash",
      comment: "",
      allowOverpayment: false,
    });

    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "delete-payment",
              paymentId: added.ok ? added.id : "",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(200);
    expect(await payments.listPayments("user-a", estimateId)).toEqual([]);
  });

  it("rejects malformed milestones and payments with a 400", async () => {
    const estimateId = await createEstimate({ totalMinor: 1_000_000 });

    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "add-milestone",
              kind: "nope",
              amount: "100",
              dueDate: "2026-01-15",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(400);
    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "add-milestone",
              kind: "stage",
              amount: "0",
              dueDate: "2026-01-15",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(400);
    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "add-payment",
              amount: "100",
              paidAt: "2026-01-10",
              method: "online",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(400);
    expect(
      statusOf(
        (
          await runAction(
            {
              intent: "add-payment",
              amount: "100",
              method: "cash",
            },
            estimateId,
          )
        ).result,
      ),
    ).toBe(400);
  });

  it("answers another user's estimate with 404 and writes nothing", async () => {
    const foreign = await createEstimate({
      userId: "user-b",
      totalMinor: 1_000_000,
    });

    const added = await runAction(
      {
        intent: "add-milestone",
        kind: "stage",
        amount: "100",
        dueDate: "2026-01-15",
      },
      foreign,
    );

    expect(added.thrown?.status).toBe(404);

    const paid = await runAction(
      {
        intent: "add-payment",
        amount: "100",
        paidAt: "2026-01-10",
        method: "cash",
      },
      foreign,
    );

    expect(paid.thrown?.status).toBe(404);
    expect(await payments.listMilestones("user-b", foreign)).toEqual([]);
    expect(await payments.listPayments("user-b", foreign)).toEqual([]);
  });
});
