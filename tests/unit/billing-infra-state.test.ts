process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mail = vi.hoisted(() => ({
  sendTemplateEmail: vi.fn<(options: unknown) => Promise<unknown>>(
    async () => ({}),
  ),
}));

const gateway = vi.hoisted(() => ({
  getPayment: vi.fn<(id: string) => Promise<unknown>>(),
}));

vi.mock("../../app/lib/email/send-template.server", () => mail);

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...gateway };
});

import { GatewayError } from "../../app/lib/billing/gateway.server";
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let webhookEventPhase: (typeof import("../../app/lib/billing/webhooks.server"))["webhookEventPhase"];
let handleYooKassaWebhook: (typeof import("../../app/lib/billing/webhooks.server"))["handleYooKassaWebhook"];
let mailEventPhase: (typeof import("../../app/lib/billing/billing-emails.server"))["mailEventPhase"];
let sendChargeSucceededEmail: (typeof import("../../app/lib/billing/billing-emails.server"))["sendChargeSucceededEmail"];
let schedulerPhase: (typeof import("../../app/lib/billing/scheduler.server"))["schedulerPhase"];
let billingSchedulerStatus: (typeof import("../../app/lib/billing/scheduler.server"))["billingSchedulerStatus"];
let ensureBillingScheduler: (typeof import("../../app/lib/billing/scheduler.server"))["ensureBillingScheduler"];
let stopBillingScheduler: (typeof import("../../app/lib/billing/scheduler.server"))["stopBillingScheduler"];
let healthLoader: () => Response;

const intervalMs = 300_000;
const base = new Date("2026-12-01T00:00:00.000Z");
const ALLOWED_IP = "203.0.113.10";
const EVENT_URL = "https://app.test/api/webhooks/yookassa";
const userId = "user-1";

function providerPayment(
  overrides: Partial<ProviderPayment> = {},
): ProviderPayment {
  return {
    id: "provider-payment-1",
    status: "succeeded",
    paid: true,
    test: false,
    amount: { value: "490.00", currency: "RUB" },
    confirmationUrl: null,
    paymentMethod: {
      id: "method-1",
      saved: true,
      card: {
        last4: "4242",
        brand: "Visa",
        expiryMonth: 12,
        expiryYear: 2030,
      },
    },
    cancellation: null,
    createdAt: null,
    ...overrides,
  };
}

function notification() {
  return {
    type: "notification",
    event: "payment.succeeded",
    object: {
      id: "provider-payment-1",
      status: "succeeded",
      paid: true,
      test: false,
      amount: { value: "490.00", currency: "RUB" },
      created_at: "2026-11-30T10:00:00.000Z",
    },
  };
}

function webhookRequest(): Request {
  return new Request(EVENT_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ALLOWED_IP,
    },
    body: JSON.stringify(notification()),
  });
}

async function seedUser() {
  await db.insert(schema.user).values({
    id: userId,
    name: "Ada",
    email: "ada@example.com",
    emailVerified: false,
  });
}

async function seedSubscription() {
  const now = new Date();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: "incomplete",
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    retryCount: 0,
    isTest: false,
    createdAt: now,
    updatedAt: now,
  });

  const [row] = await db
    .select()
    .from(billingSchema.subscription)
    .where(eq(billingSchema.subscription.userId, userId));

  return row;
}

async function seedPayment(subscriptionId: string) {
  const now = new Date();
  const id = randomUUID();

  await db.insert(billingSchema.payment).values({
    id,
    userId,
    subscriptionId,
    kind: "initial",
    periodIndex: 0,
    attempt: 1,
    providerPaymentId: "provider-payment-1",
    idempotencyKey: "test:" + id,
    status: "pending",
    amountMinor: 49_000,
    currency: "RUB",
    confirmationUrl: "https://pay.test/checkout",
    isTest: false,
    receiptState: "none",
    createdAt: now,
    updatedAt: now,
    settledAt: null,
  });

  const [row] = await db
    .select()
    .from(billingSchema.payment)
    .where(eq(billingSchema.payment.id, id));

  return row;
}

async function eventRows() {
  return db.select().from(billingSchema.billingEvent);
}

async function webhookEventRows() {
  return (await eventRows()).filter(
    (row) => !row.eventType.startsWith("mail."),
  );
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");

  const webhooks = await import("../../app/lib/billing/webhooks.server");

  webhookEventPhase = webhooks.webhookEventPhase;
  handleYooKassaWebhook = webhooks.handleYooKassaWebhook;

  const emails = await import("../../app/lib/billing/billing-emails.server");

  mailEventPhase = emails.mailEventPhase;
  sendChargeSucceededEmail = emails.sendChargeSucceededEmail;

  const scheduler = await import("../../app/lib/billing/scheduler.server");

  schedulerPhase = scheduler.schedulerPhase;
  billingSchedulerStatus = scheduler.billingSchedulerStatus;
  ensureBillingScheduler = scheduler.ensureBillingScheduler;
  stopBillingScheduler = scheduler.stopBillingScheduler;

  healthLoader = (await import("../../app/routes/api.health")).loader;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  process.env.BILLING_WEBHOOK_IPS = "203.0.113.0/24";
  vi.stubEnv("NIGHTMAIL_API_KEY", "test-key");
  vi.stubEnv("NIGHTMAIL_FROM_EMAIL", "hello@example.com");

  mail.sendTemplateEmail.mockReset();
  mail.sendTemplateEmail.mockResolvedValue({});
  gateway.getPayment.mockReset();

  await db.delete(billingSchema.billingEvent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(schema.user);

  await seedUser();
});

afterEach(() => {
  stopBillingScheduler();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("webhook event phase", () => {
  it("names a first delivery received, a finished one processed and a repeat duplicate", () => {
    expect(webhookEventPhase(null, true)).toBe("received");
    expect(webhookEventPhase({ processedAt: base }, false)).toBe("processed");
    expect(webhookEventPhase({ processedAt: null }, false)).toBe("duplicate");
    // The row can vanish between the conflict and the read; the provider
    // retries rather than applying with no forensic trail.
    expect(webhookEventPhase(null, false)).toBe("duplicate");
  });

  it("acknowledges a processed duplicate without touching state twice", async () => {
    const subscription = await seedSubscription();
    const payment = await seedPayment(subscription.id);
    gateway.getPayment.mockResolvedValue(providerPayment());

    const first = await handleYooKassaWebhook(webhookRequest());
    const [afterFirst] = await webhookEventRows();
    const [subscriptionAfterFirst] = await db
      .select()
      .from(billingSchema.subscription);
    const [paymentAfterFirst] = await db.select().from(billingSchema.payment);

    const second = await handleYooKassaWebhook(webhookRequest());
    const [afterSecond] = await webhookEventRows();
    const [subscriptionAfterSecond] = await db
      .select()
      .from(billingSchema.subscription);
    const [paymentAfterSecond] = await db.select().from(billingSchema.payment);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(gateway.getPayment).toHaveBeenCalledTimes(1);
    expect(afterFirst.state).toBe("processed");
    expect(afterSecond.state).toBe("processed");
    expect(afterSecond.processedAt).toEqual(afterFirst.processedAt);
    expect(subscriptionAfterSecond).toEqual(subscriptionAfterFirst);
    expect(paymentAfterSecond).toEqual(paymentAfterFirst);
    expect(paymentAfterFirst.id).toBe(payment.id);
    await expect(webhookEventRows()).resolves.toHaveLength(1);
  });

  it("lets a duplicate that died mid-flight finish the work", async () => {
    const subscription = await seedSubscription();
    await seedPayment(subscription.id);
    gateway.getPayment.mockRejectedValueOnce(
      new GatewayError({
        kind: "timeout",
        message: "timed out",
        retryable: true,
      }),
    );

    const failed = await handleYooKassaWebhook(webhookRequest());
    const [interrupted] = await webhookEventRows();

    expect(failed.status).toBe(503);
    expect(interrupted.processedAt).toBeNull();
    expect(interrupted.state).toBe("received");

    gateway.getPayment.mockResolvedValue(providerPayment());

    const retried = await handleYooKassaWebhook(webhookRequest());
    const [finished] = await webhookEventRows();

    expect(retried.status).toBe(200);
    expect(finished.processedAt).toBeInstanceOf(Date);
    expect(finished.state).toBe("processed");
    await expect(webhookEventRows()).resolves.toHaveLength(1);
  });
});

describe("mail event phase", () => {
  it("names skipped sends, the claim window and the send outcome", () => {
    const healthy = {
      configured: true,
      recipient: true,
      claimWon: true,
      sendResult: "not_attempted" as const,
    };

    expect(mailEventPhase({ ...healthy, configured: false })).toBe("skipped");
    expect(mailEventPhase({ ...healthy, recipient: false })).toBe("skipped");
    expect(mailEventPhase({ ...healthy, claimWon: false })).toBe("skipped");
    expect(mailEventPhase(healthy)).toBe("claimed");
    expect(mailEventPhase({ ...healthy, sendResult: "sent" })).toBe("sent");
    expect(mailEventPhase({ ...healthy, sendResult: "failed" })).toBe("failed");
  });

  it("claims the row before the send, then records it as sent", async () => {
    const subscription = await seedSubscription();
    const payment = await seedPayment(subscription.id);
    const observed: Array<{ state: string | null; claimed: boolean }> = [];

    mail.sendTemplateEmail.mockImplementation(async () => {
      const [row] = await eventRows();

      observed.push({
        state: row.state ?? null,
        claimed: row.processedAt instanceof Date,
      });

      return {};
    });

    await expect(sendChargeSucceededEmail(subscription, payment)).resolves.toBe(
      true,
    );

    expect(observed).toEqual([{ state: "claimed", claimed: true }]);

    const [event] = await eventRows();

    expect(event.state).toBe("sent");
    expect(event.processedAt).toBeInstanceOf(Date);

    // A repeated notification loses the claim and sends nothing again.
    await expect(sendChargeSucceededEmail(subscription, payment)).resolves.toBe(
      false,
    );
    expect(mail.sendTemplateEmail).toHaveBeenCalledTimes(1);
    await expect(eventRows()).resolves.toHaveLength(1);
  });

  it("records a failed send as failed and never repeats it", async () => {
    const subscription = await seedSubscription();
    const payment = await seedPayment(subscription.id);

    mail.sendTemplateEmail.mockRejectedValue(new Error("provider down"));

    await expect(sendChargeSucceededEmail(subscription, payment)).resolves.toBe(
      false,
    );

    const [failed] = await eventRows();

    expect(failed.state).toBe("failed");
    expect(failed.processedAt).toBeInstanceOf(Date);

    // The claim stays: a retried notice is not a second send.
    await expect(sendChargeSucceededEmail(subscription, payment)).resolves.toBe(
      false,
    );

    const [stillFailed] = await eventRows();

    expect(stillFailed.state).toBe("failed");
    expect(mail.sendTemplateEmail).toHaveBeenCalledTimes(1);
    await expect(eventRows()).resolves.toHaveLength(1);
  });

  it("claims nothing for a skipped send", async () => {
    const subscription = await seedSubscription();
    const payment = await seedPayment(subscription.id);

    vi.unstubAllEnvs();
    delete process.env.NIGHTMAIL_API_KEY;
    delete process.env.NIGHTMAIL_FROM_EMAIL;

    await expect(sendChargeSucceededEmail(subscription, payment)).resolves.toBe(
      false,
    );
    await expect(eventRows()).resolves.toHaveLength(0);

    vi.stubEnv("NIGHTMAIL_API_KEY", "test-key");
    vi.stubEnv("NIGHTMAIL_FROM_EMAIL", "hello@example.com");

    // No recipient row is another skip that never reaches the claim.
    await expect(
      sendChargeSucceededEmail(
        { ...subscription, userId: "missing-user" },
        payment,
      ),
    ).resolves.toBe(false);
    await expect(eventRows()).resolves.toHaveLength(0);
    expect(mail.sendTemplateEmail).not.toHaveBeenCalled();
  });
});

describe("scheduler phase", () => {
  const state = {
    startedAt: base,
    intervalMs,
    lastTickAt: null,
    lastTickFailedAt: null,
  };

  it("is stopped before the clock has started", () => {
    expect(
      schedulerPhase(base, {
        startedAt: null,
        intervalMs: null,
        lastTickAt: null,
        lastTickFailedAt: null,
      }),
    ).toBe("stopped");
  });

  it("stays fresh at exactly two intervals and is stale one millisecond later", () => {
    expect(
      schedulerPhase(new Date(base.getTime() + 2 * intervalMs), state),
    ).toBe("fresh");
    expect(
      schedulerPhase(new Date(base.getTime() + 2 * intervalMs + 1), state),
    ).toBe("stale");

    const lastTickAt = new Date(base.getTime() + intervalMs);

    expect(
      schedulerPhase(new Date(lastTickAt.getTime() + 2 * intervalMs), {
        ...state,
        lastTickAt,
      }),
    ).toBe("fresh");
    expect(
      schedulerPhase(new Date(lastTickAt.getTime() + 2 * intervalMs + 1), {
        ...state,
        lastTickAt,
      }),
    ).toBe("stale");
  });

  it("is failing when the last attempt threw after the last success", () => {
    const lastTickAt = new Date(base.getTime() + intervalMs);

    expect(
      schedulerPhase(new Date(base.getTime() + intervalMs + 1000), {
        ...state,
        lastTickAt,
        lastTickFailedAt: new Date(base.getTime() + intervalMs + 500),
      }),
    ).toBe("failing");

    // A later success clears the failing phase.
    expect(
      schedulerPhase(new Date(base.getTime() + intervalMs + 2000), {
        ...state,
        lastTickAt: new Date(base.getTime() + intervalMs + 1500),
        lastTickFailedAt: new Date(base.getTime() + intervalMs + 500),
      }),
    ).toBe("fresh");
  });

  it("reports a stale clock ahead of a failing one", () => {
    expect(
      schedulerPhase(new Date(base.getTime() + 3 * intervalMs), {
        ...state,
        lastTickFailedAt: new Date(base.getTime() + 1000),
      }),
    ).toBe("stale");
  });

  it("exposes the phase on the heartbeat and the health probe", async () => {
    ensureBillingScheduler();

    expect(billingSchedulerStatus().phase).toBe("fresh");

    const response = healthLoader();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      billing: { running: true, stale: false, phase: "fresh" },
    });

    stopBillingScheduler();

    expect(billingSchedulerStatus().phase).toBe("stopped");
  });
});
