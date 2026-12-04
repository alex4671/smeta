process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { count } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { seedProPlan } from "./plan-fixture";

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

import {
  action as shareAction,
  loader as shareLoader,
} from "../../app/routes/s.$token";
import {
  action as webhookAction,
  loader as webhookLoader,
} from "../../app/routes/api.webhooks.yookassa";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";
import { formatAmountMinor } from "../../app/lib/utils/money";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PaymentsSchema = typeof import("../../app/lib/db/payments-schema");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Payments = typeof import("../../app/lib/payments/payments.server");
type Online = typeof import("../../app/lib/payments/online.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let paymentsSchema: PaymentsSchema;
let notificationsSchema: NotificationsSchema;
let share: Share;
let payments: Payments;
let online: Online;

const IP = "203.0.113.55";
const WEBHOOK_IP = "77.75.156.11";
const day = (iso: string) => new Date(iso + "T00:00:00.000Z");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

function requestFor(
  path: string,
  method: "GET" | "POST",
  fields: Record<string, string> = {},
  options: { origin?: string | null; ip?: string; json?: string } = {},
): Request {
  const headers = new Headers({
    "x-forwarded-for": options.ip ?? IP,
    "user-agent": "Mozilla/5.0 Route Test",
  });
  const origin =
    options.origin === undefined ? "http://localhost" : options.origin;

  if (origin !== null) headers.set("origin", origin);

  const init: RequestInit = { method, headers };

  if (method === "POST") {
    if (options.json !== undefined) {
      headers.set("content-type", "application/json");
      init.body = options.json;
    } else {
      init.body = form(fields);
    }
  }

  return new Request("http://localhost" + path, init);
}

type RouteHandler = (args: unknown) => Promise<unknown>;

async function run(
  handler: unknown,
  request: Request,
  params: Record<string, string> = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    return {
      result: await (handler as RouteHandler)({
        request,
        params,
        context: {},
      }),
    };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function statusOf(result: unknown): number {
  const candidate = result as {
    status?: number;
    init?: { status?: number };
  };

  return candidate.status ?? candidate.init?.status ?? 200;
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

function locationOf(result: unknown): string | null {
  return (result as { headers?: Headers }).headers?.get("location") ?? null;
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function sharedEstimate(
  options: {
    userId?: string;
    status?: string;
    totalMinor?: number;
    purpose?: "all" | "view" | "approval" | "payment";
    expiresAt?: Date | null;
  } = {},
): Promise<{ estimateId: string; token: string }> {
  const estimateId = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id: estimateId,
    userId: options.userId ?? "user-a",
    title: "Ремонт кухни",
    number: "12/2026",
    status: options.status ?? "sent",
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const sectionId = randomUUID();

  await db.insert(estimatesSchema.estimateSection).values({
    id: sectionId,
    estimateId,
    title: "Работы",
    position: 0,
  });
  await db.insert(estimatesSchema.estimateItem).values({
    id: randomUUID(),
    sectionId,
    name: "Работа",
    unit: "шт.",
    quantityMilli: 1_000,
    unitPriceMinor: options.totalMinor ?? 1_000_000,
    position: 0,
  });

  const issued = await share.issueShareLink(
    options.userId ?? "user-a",
    estimateId,
    {
      purpose: options.purpose ?? "all",
      expiresAt: options.expiresAt ?? null,
    },
  );

  if (!issued) throw new Error("link not issued");

  return { estimateId, token: issued.token };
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

function webhookRequest(
  body: Record<string, unknown>,
  method: "GET" | "POST" = "POST",
): Request {
  return requestFor(
    "/api/webhooks/yookassa",
    method,
    {},
    {
      ip: WEBHOOK_IP,
      json: JSON.stringify(body),
    },
  );
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  paymentsSchema = await import("../../app/lib/db/payments-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  share = await import("../../app/lib/estimates/share-token.server");
  payments = await import("../../app/lib/payments/payments.server");
  online = await import("../../app/lib/payments/online.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  vi.clearAllMocks();
  resetRateLimits();
  await db.delete(paymentsSchema.estimatePaymentRefund);
  await db.delete(paymentsSchema.estimatePayment);
  await db.delete(paymentsSchema.estimatePaymentMilestone);
  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(estimatesSchema.shareView);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedProPlan(db, "user-a");
  await seedUser("user-b");
});

describe("public payment action", () => {
  it("opens a provider payment for a stage and redirects to its page", async () => {
    const { estimateId, token } = await sharedEstimate();
    const milestoneId = await createStage(estimateId);

    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment(300_000, { id: "pay-1" }),
    );

    const { result } = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "pay",
        milestoneId,
        amount: "3000",
        method: "card",
        email: "client@example.com",
      }),
      { token },
    );

    expect(statusOf(result)).toBe(302);
    expect(locationOf(result)).toBe("https://pay.test/checkout");

    const [row] = await payments.listPayments("user-a", estimateId);

    expect(row).toMatchObject({
      amountMinor: 300_000,
      milestoneId,
      status: "pending",
      providerPaymentId: "pay-1",
    });
  });

  it("ignores a client-supplied amount above the stage remainder", async () => {
    const { estimateId, token } = await sharedEstimate();
    const milestoneId = await createStage(estimateId, 400_000);

    const { result } = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "pay",
        milestoneId,
        amount: "5000",
        method: "card",
      }),
      { token },
    );

    expect(statusOf(result)).toBe(400);
    expect(String(dataOf(result).error)).toContain("остатка этапа");
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    expect(await payments.listPayments("user-a", estimateId)).toEqual([]);
  });

  it("refuses cross-origin payment and a stage of a foreign estimate", async () => {
    const { estimateId, token } = await sharedEstimate();
    const milestoneId = await createStage(estimateId);

    const crossOrigin = await run(
      shareAction,
      requestFor(
        "/s/" + token,
        "POST",
        { intent: "pay", milestoneId, method: "card" },
        { origin: "https://evil.example" },
      ),
      { token },
    );

    expect(statusOf(crossOrigin.result)).toBe(403);

    const foreign = await sharedEstimate({ userId: "user-b" });
    const foreignStage = await payments.addMilestone(
      "user-b",
      foreign.estimateId,
      {
        kind: "advance",
        amountMinor: 100_000,
        dueDate: day("2030-02-01"),
        status: "planned",
      },
    );

    const stolen = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "pay",
        milestoneId: foreignStage.ok ? foreignStage.id : "",
        method: "card",
      }),
      { token },
    );

    expect(stolen.thrown?.status).toBe(404);
  });

  it("checks the link purpose and its expiry", async () => {
    const viewOnly = await sharedEstimate({ purpose: "view" });
    const viewStage = await createStage(viewOnly.estimateId);
    const blocked = await run(
      shareAction,
      requestFor("/s/" + viewOnly.token, "POST", {
        intent: "pay",
        milestoneId: viewStage,
        method: "card",
      }),
      { token: viewOnly.token },
    );

    expect(statusOf(blocked.result)).toBe(403);

    const paymentOnly = await sharedEstimate({ purpose: "payment" });
    const approvalBlocked = await run(
      shareAction,
      requestFor("/s/" + paymentOnly.token, "POST", {
        intent: "approve",
        name: "Иван",
        phone: "+7 900 111-22-33",
        consent: "yes",
      }),
      { token: paymentOnly.token },
    );

    expect(statusOf(approvalBlocked.result)).toBe(403);

    const expired = await sharedEstimate({
      expiresAt: new Date(Date.now() - 60_000),
    });
    const expiredStage = await createStage(expired.estimateId);
    const gone = await run(
      shareAction,
      requestFor("/s/" + expired.token, "POST", {
        intent: "pay",
        milestoneId: expiredStage,
        method: "card",
      }),
      { token: expired.token },
    );

    expect(gone.thrown?.status).toBe(404);
  });

  it("refuses a draft estimate with a 409", async () => {
    const { estimateId, token } = await sharedEstimate({ status: "draft" });
    const milestoneId = await createStage(estimateId);

    const { result } = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "pay",
        milestoneId,
        method: "card",
      }),
      { token },
    );

    expect(statusOf(result)).toBe(409);
  });
});

describe("public page", () => {
  it("renders the stage list without exposing a payer address or provider id", async () => {
    const { estimateId, token } = await sharedEstimate();
    const milestoneId = await createStage(estimateId, 400_000);

    const { result } = await run(
      shareLoader,
      requestFor("/s/" + token, "GET"),
      { token },
    );
    const page = result as {
      paymentMilestones: Array<Record<string, unknown>>;
      payment: Record<string, unknown>;
    };

    expect(page.paymentMilestones).toMatchObject([
      {
        id: milestoneId,
        amountLabel: "4 000 ₽",
        remainingLabel: "4 000 ₽",
      },
    ]);
    expect(page.payment).toMatchObject({
      totalLabel: "10 000 ₽",
      receivedLabel: "0 ₽",
      debtLabel: "10 000 ₽",
      selected: null,
    });
    expect(JSON.stringify(page.payment)).not.toContain("client@example.com");
  });
});

describe("provider webhook", () => {
  it("applies a payment once and acknowledges the repeated event", async () => {
    const { estimateId, token } = await sharedEstimate();
    const milestoneId = await createStage(estimateId);

    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment(300_000, { id: "pay-1" }),
    );
    const started = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "pay",
        milestoneId,
        amount: "3000",
        method: "card",
      }),
      { token },
    );

    expect(statusOf(started.result)).toBe(302);

    provider.getPayment.mockResolvedValue(
      providerPayment(300_000, {
        id: "pay-1",
        status: "succeeded",
        paid: true,
        confirmationUrl: null,
      }),
    );

    const body = {
      type: "notification",
      event: "payment.succeeded",
      object: { id: "pay-1" },
    };
    const first = await run(webhookAction, webhookRequest(body));

    expect(statusOf(first.result)).toBe(200);
    expect(await (first.result as Response).json()).toMatchObject({
      status: "ok",
    });

    const second = await run(webhookAction, webhookRequest(body));

    expect(statusOf(second.result)).toBe(200);
    expect(await (second.result as Response).json()).toMatchObject({
      status: "duplicate",
    });

    expect(
      (await payments.getEstimateMoney("user-a", estimateId))?.summary
        .receivedMinor,
    ).toBe(300_000);
    expect(await payments.listPayments("user-a", estimateId)).toHaveLength(1);
    expect(
      await db
        .select({ value: count() })
        .from(notificationsSchema.notificationEvent),
    ).toEqual([{ value: 1 }]);
  });

  it("ignores an estimate payment notification it does not own", async () => {
    provider.getPayment.mockResolvedValue(
      providerPayment(100_000, {
        id: "unknown-pay",
        status: "succeeded",
        paid: true,
        confirmationUrl: null,
      }),
    );

    const { result } = await run(
      webhookAction,
      webhookRequest({
        type: "notification",
        event: "payment.succeeded",
        object: { id: "unknown-pay" },
      }),
    );

    expect(statusOf(result)).toBe(200);
    expect(await (result as Response).json()).toMatchObject({
      status: "unknown_object",
    });
  });

  it("finishes a pending estimate refund from the provider notification", async () => {
    const { estimateId, token } = await sharedEstimate();
    const milestoneId = await createStage(estimateId);

    provider.createInitialPayment.mockResolvedValueOnce(
      providerPayment(400_000, { id: "pay-1" }),
    );
    const started = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "pay",
        milestoneId,
        method: "card",
        email: "client@example.com",
      }),
      { token },
    );

    expect(statusOf(started.result)).toBe(302);

    await online.applyEstimateOnlinePayment(
      (await payments.listPayments("user-a", estimateId))[0]!.id,
      providerPayment(400_000, {
        id: "pay-1",
        status: "succeeded",
        paid: true,
        confirmationUrl: null,
      }),
    );

    const [payment] = await payments.listPayments("user-a", estimateId);

    provider.createRefund.mockResolvedValueOnce({
      id: "refund-1",
      status: "pending",
      amount: { value: "1500.00", currency: "RUB" },
      createdAt: null,
    });
    const refund = await online.requestEstimatePaymentRefund({
      userId: "user-a",
      estimateId,
      paymentId: payment!.id,
      amountMinor: 150_000,
    });

    expect(refund).toMatchObject({ ok: true, status: "pending" });

    provider.getRefund.mockResolvedValue({
      id: "refund-1",
      status: "succeeded",
      amount: { value: "1500.00", currency: "RUB" },
      createdAt: null,
    });
    const { result } = await run(
      webhookAction,
      webhookRequest({
        type: "notification",
        event: "refund.succeeded",
        object: { id: "refund-1" },
      }),
    );

    expect(statusOf(result)).toBe(200);
    expect(await (result as Response).json()).toMatchObject({
      status: "ok",
    });

    const money = await payments.getEstimateMoney("user-a", estimateId);

    expect(money?.payments[0]).toMatchObject({
      status: "succeeded",
      refundedMinor: 150_000,
    });
    expect(money?.summary.receivedMinor).toBe(250_000);
  });

  it("keeps the endpoint method and address guards", async () => {
    const get = await run(webhookLoader, webhookRequest({}, "GET"));

    expect(statusOf(get.result)).toBe(405);

    const outside = await run(
      webhookAction,
      requestFor(
        "/api/webhooks/yookassa",
        "POST",
        {},
        {
          ip: "203.0.113.9",
          json: "{}",
        },
      ),
    );

    expect(statusOf(outside.result)).toBe(403);
  });
});
