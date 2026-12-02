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

const provider = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  createRenewalPayment: vi.fn<() => Promise<unknown>>(),
  getPayment: vi.fn<(id: string) => Promise<unknown>>(),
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

import { GatewayError } from "../../app/lib/billing/gateway.server";
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";
import {
  isAddressAllowed,
  parseAddressRange,
  parseIpAddress,
} from "../../app/lib/billing/webhook-address.server";

const SHOP_ID = "shop-1";
const SECRET_KEY = "secret-1";
const ALLOWED_IP = "203.0.113.10";
const REJECTED_IP = "198.51.100.7";
const EVENT_URL = "https://app.test/api/webhooks/yookassa";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type RouteLoader = (args: { request: Request }) => Promise<Response>;

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let handleYooKassaWebhook: (typeof import("../../app/lib/billing/webhooks.server"))["handleYooKassaWebhook"];
let sweepPendingPayments: (typeof import("../../app/lib/billing/scheduler.server"))["sweepPendingPayments"];
let runBillingTick: (typeof import("../../app/lib/billing/scheduler.server"))["runBillingTick"];
let ensureBillingScheduler: (typeof import("../../app/lib/billing/scheduler.server"))["ensureBillingScheduler"];
let stopBillingScheduler: (typeof import("../../app/lib/billing/scheduler.server"))["stopBillingScheduler"];
let hasProAccess: (typeof import("../../app/lib/billing/entitlement.server"))["hasProAccess"];
let routeLoader: RouteLoader;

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

function notification(
  event = "payment.succeeded",
  object: Record<string, unknown> = {
    id: "provider-payment-1",
    status: "succeeded",
    paid: true,
    test: false,
    amount: { value: "490.00", currency: "RUB" },
    created_at: "2026-11-30T10:00:00.000Z",
  },
) {
  return { type: "notification", event, object };
}

function webhookRequest(
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(EVENT_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ALLOWED_IP,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function getRequest(): Request {
  return new Request(EVENT_URL);
}

async function seedUser(id = userId) {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedCheckout({
  paymentStatus = "pending" as "pending" | "succeeded",
  providerPaymentId = "provider-payment-1",
  updatedAt = new Date(),
} = {}) {
  const now = new Date();
  const subscriptionId = randomUUID();
  const paymentId = randomUUID();

  await db.insert(billingSchema.subscription).values({
    id: subscriptionId,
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

  await db.insert(billingSchema.payment).values({
    id: paymentId,
    userId,
    subscriptionId,
    kind: "initial",
    periodIndex: 0,
    attempt: 1,
    providerPaymentId,
    idempotencyKey: "checkout:" + paymentId,
    status: paymentStatus,
    amountMinor: 49_000,
    currency: "RUB",
    confirmationUrl: "https://pay.test/checkout",
    isTest: false,
    receiptState: "none",
    createdAt: now,
    updatedAt,
    settledAt: null,
  });

  return { subscriptionId, paymentId };
}

async function subscriptionRow() {
  const [row] = await db
    .select()
    .from(billingSchema.subscription)
    .where(eq(billingSchema.subscription.userId, userId));

  return row;
}

async function paymentRow(paymentId: string) {
  const [row] = await db
    .select()
    .from(billingSchema.payment)
    .where(eq(billingSchema.payment.id, paymentId));

  return row;
}

async function eventRows() {
  return db.select().from(billingSchema.billingEvent);
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");

  const webhooks = await import("../../app/lib/billing/webhooks.server");
  handleYooKassaWebhook = webhooks.handleYooKassaWebhook;

  const scheduler = await import("../../app/lib/billing/scheduler.server");
  sweepPendingPayments = scheduler.sweepPendingPayments;
  runBillingTick = scheduler.runBillingTick;
  ensureBillingScheduler = scheduler.ensureBillingScheduler;
  stopBillingScheduler = scheduler.stopBillingScheduler;

  hasProAccess = (await import("../../app/lib/billing/entitlement.server"))
    .hasProAccess;

  routeLoader = (await import("../../app/routes/api.webhooks.yookassa"))
    .loader as unknown as RouteLoader;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = SHOP_ID;
  process.env.YOOKASSA_SECRET_KEY = SECRET_KEY;
  process.env.BILLING_WEBHOOK_IPS = "203.0.113.0/24,2a02:5180::/32";
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  delete process.env.AUTH_TRUSTED_PROXY_HOPS;

  provider.getPayment.mockReset();

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser();
});

afterEach(() => {
  delete process.env.BILLING_WEBHOOK_IPS;
  vi.restoreAllMocks();
});

describe("webhook address allowlist", () => {
  it("matches the inclusive edges of an IPv4 CIDR and not the next address", () => {
    const range = ["185.71.76.0/27"];

    expect(isAddressAllowed("185.71.76.0", range)).toBe(true);
    expect(isAddressAllowed("185.71.76.31", range)).toBe(true);
    expect(isAddressAllowed("185.71.76.32", range)).toBe(false);
    expect(isAddressAllowed("185.71.75.255", range)).toBe(false);
  });

  it("matches an exact IPv4 address only", () => {
    const range = ["77.75.156.11"];

    expect(isAddressAllowed("77.75.156.11", range)).toBe(true);
    expect(isAddressAllowed("77.75.156.10", range)).toBe(false);
    expect(isAddressAllowed("77.75.156.12", range)).toBe(false);
  });

  it("matches an IPv6 prefix on its boundary", () => {
    const range = ["2a02:5180::/32"];

    expect(isAddressAllowed("2a02:5180::1", range)).toBe(true);
    expect(isAddressAllowed("2a02:5180:ffff:ffff::1", range)).toBe(true);
    expect(isAddressAllowed("2a02:5181::1", range)).toBe(false);
    expect(isAddressAllowed("2a02:517f::1", range)).toBe(false);
  });

  it("treats a bare IPv6 as an exact address", () => {
    expect(parseAddressRange("2001:db8::1")?.prefixLength).toBe(128);
    expect(isAddressAllowed("2001:db8::1", ["2001:db8::1"])).toBe(true);
    expect(isAddressAllowed("2001:db8::2", ["2001:db8::1"])).toBe(false);
  });

  it("compares compressed and expanded forms of the same IPv6 address", () => {
    expect(parseIpAddress("2a02:5180::1")?.bytes).toEqual(
      parseIpAddress("2a02:5180:0000:0000:0000:0000:0000:0001")?.bytes,
    );
    expect(isAddressAllowed("2a02:5180:0:0:0:0:0:1", ["2a02:5180::/32"])).toBe(
      true,
    );
  });

  it("does not match an address of another family", () => {
    expect(isAddressAllowed("203.0.113.10", ["2a02:5180::/32"])).toBe(false);
    expect(isAddressAllowed("2a02:5180::1", ["203.0.113.0/24"])).toBe(false);
  });

  it("ignores malformed entries instead of widening the match", () => {
    expect(isAddressAllowed("203.0.113.10", ["203.0.113.0/33"])).toBe(false);
    expect(isAddressAllowed("203.0.113.10", ["203.0.113"])).toBe(false);
    expect(isAddressAllowed("not-an-address", ["0.0.0.0/0"])).toBe(false);
  });

  it("accepts bracketed addresses and an optional IPv4 port", () => {
    expect(isAddressAllowed("[2a02:5180::1]", ["2a02:5180::/32"])).toBe(true);
    expect(isAddressAllowed("203.0.113.10:443", ["203.0.113.0/24"])).toBe(true);
  });
});

describe("webhook endpoint", () => {
  it("answers GET with 405 and an Allow header", async () => {
    const response = await routeLoader({ request: getRequest() });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  it("activates on a success notification from an allowed address", async () => {
    const { paymentId } = await seedCheckout();
    provider.getPayment.mockResolvedValue(providerPayment());

    const response = await handleYooKassaWebhook(
      webhookRequest(notification()),
    );

    expect(response.status).toBe(200);
    expect(provider.getPayment).toHaveBeenCalledWith("provider-payment-1");

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("active");
    expect(subscription.currentPeriodEnd).toBeInstanceOf(Date);
    expect(subscription.paymentMethodId).toBe("method-1");

    const row = await paymentRow(paymentId);
    expect(row.status).toBe("succeeded");

    await expect(hasProAccess(userId)).resolves.toBe(true);
  });

  it("does nothing for a notification from outside the ranges", async () => {
    await seedCheckout();

    const response = await handleYooKassaWebhook(
      webhookRequest(notification(), { "x-forwarded-for": REJECTED_IP }),
    );

    expect(response.status).toBe(403);
    expect(provider.getPayment).not.toHaveBeenCalled();

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("incomplete");
    await expect(eventRows()).resolves.toHaveLength(0);
  });

  it("uses the same trusted forwarded hop as clientIp", async () => {
    await seedCheckout();
    provider.getPayment.mockResolvedValue(providerPayment());

    // The last hop is the one the trusted proxy appended.
    const rejected = await handleYooKassaWebhook(
      webhookRequest(notification("payment.succeeded"), {
        "x-forwarded-for": ALLOWED_IP + ", " + REJECTED_IP,
      }),
    );
    expect(rejected.status).toBe(403);

    const allowed = await handleYooKassaWebhook(
      webhookRequest(notification("payment.succeeded"), {
        "x-forwarded-for": REJECTED_IP + ", " + ALLOWED_IP,
      }),
    );
    expect(allowed.status).toBe(200);
  });

  it("rejects a malformed payload without touching state", async () => {
    await seedCheckout();

    const response = await handleYooKassaWebhook(webhookRequest("{not json"));

    expect(response.status).toBe(400);
    expect(provider.getPayment).not.toHaveBeenCalled();
    await expect(eventRows()).resolves.toHaveLength(0);
  });

  it("rejects a known event without an object id", async () => {
    await seedCheckout();

    const response = await handleYooKassaWebhook(
      webhookRequest({ type: "notification", event: "payment.succeeded" }),
    );

    expect(response.status).toBe(400);
    await expect(eventRows()).resolves.toHaveLength(0);
  });

  it("accepts and ignores an unknown event", async () => {
    await seedCheckout();

    const response = await handleYooKassaWebhook(
      webhookRequest(notification("refund.created", { id: "refund-1" })),
    );

    expect(response.status).toBe(200);
    expect(provider.getPayment).not.toHaveBeenCalled();

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("incomplete");
    await expect(eventRows()).resolves.toHaveLength(0);
  });

  it("rejects an oversized body before parsing it", async () => {
    await seedCheckout();
    const huge = JSON.stringify({
      event: "payment.succeeded",
      object: { id: "provider-payment-1", padding: "a".repeat(70_000) },
    });

    const response = await handleYooKassaWebhook(webhookRequest(huge));

    expect(response.status).toBe(413);
    await expect(eventRows()).resolves.toHaveLength(0);
  });

  it("changes state once when the same notification arrives twice", async () => {
    await seedCheckout();
    provider.getPayment.mockResolvedValue(providerPayment());

    const first = await handleYooKassaWebhook(webhookRequest(notification()));
    const afterFirst = await subscriptionRow();

    const second = await handleYooKassaWebhook(webhookRequest(notification()));
    const afterSecond = await subscriptionRow();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(provider.getPayment).toHaveBeenCalledTimes(1);
    expect(afterSecond.currentPeriodEnd).toEqual(afterFirst.currentPeriodEnd);
    await expect(eventRows()).resolves.toHaveLength(1);
  });

  it("applies the re-fetched record when the body disagrees", async () => {
    const { paymentId } = await seedCheckout();
    provider.getPayment.mockResolvedValue(providerPayment());

    const response = await handleYooKassaWebhook(
      webhookRequest(
        notification("payment.succeeded", {
          id: "provider-payment-1",
          status: "canceled",
          paid: false,
          amount: { value: "1.00", currency: "RUB" },
        }),
      ),
    );

    expect(response.status).toBe(200);

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("active");

    const row = await paymentRow(paymentId);
    expect(row.status).toBe("succeeded");
    expect(row.amountMinor).toBe(49_000);
  });

  it("leaves an event unprocessed when the re-fetch fails, then finishes it", async () => {
    const { paymentId } = await seedCheckout();

    provider.getPayment.mockRejectedValueOnce(
      new GatewayError({
        kind: "timeout",
        message: "timed out",
        retryable: true,
      }),
    );

    const failed = await handleYooKassaWebhook(webhookRequest(notification()));

    expect(failed.status).toBe(503);
    expect((await subscriptionRow()).status).toBe("incomplete");

    const [event] = await eventRows();
    expect(event.processedAt).toBeNull();

    provider.getPayment.mockResolvedValue(providerPayment());

    const retried = await handleYooKassaWebhook(webhookRequest(notification()));

    expect(retried.status).toBe(200);
    expect((await subscriptionRow()).status).toBe("active");
    expect((await paymentRow(paymentId)).status).toBe("succeeded");
    await expect(eventRows()).resolves.toHaveLength(1);
  });

  it("acknowledges an object that is not ours without changing state", async () => {
    await seedCheckout();

    provider.getPayment.mockResolvedValue(
      providerPayment({ id: "provider-not-ours" }),
    );

    const response = await handleYooKassaWebhook(
      webhookRequest(
        notification("payment.succeeded", { id: "provider-not-ours" }),
      ),
    );

    expect(response.status).toBe(200);
    expect((await subscriptionRow()).status).toBe("incomplete");

    const [event] = await eventRows();
    expect(event.processedAt).toBeInstanceOf(Date);
  });

  it("stores and logs no card number, method id or credential", async () => {
    await seedCheckout();
    provider.getPayment.mockResolvedValue(providerPayment());

    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await handleYooKassaWebhook(
      webhookRequest({
        type: "notification",
        event: "payment.succeeded",
        object: {
          id: "provider-payment-1",
          status: "succeeded",
          amount: { value: "490.00", currency: "RUB" },
          payment_method: {
            id: "method-secret",
            saved: true,
            card: { last4: "4242" },
          },
        },
      }),
    );

    expect(response.status).toBe(200);

    const logs = info.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logs).not.toContain("4242");
    expect(logs).not.toContain("method-1");
    expect(logs).not.toContain("method-secret");
    expect(logs).not.toContain(SECRET_KEY);

    const [event] = await eventRows();
    expect(event.payload).not.toContain("4242");
    expect(event.payload).not.toContain("method-1");
    expect(event.payload).not.toContain("method-secret");
    expect(event.payload).not.toContain(SECRET_KEY);
    expect(JSON.parse(event.payload)).toEqual({
      event: "payment.succeeded",
      objectId: "provider-payment-1",
      status: "succeeded",
      amount: { value: "490.00", currency: "RUB" },
      test: null,
      createdAt: null,
    });
  });
});

describe("pending payment sweep", () => {
  it("activates a pending payment with no browser involved", async () => {
    const { paymentId } = await seedCheckout({
      updatedAt: new Date(Date.now() - 5 * 60_000),
    });
    provider.getPayment.mockResolvedValue(providerPayment());

    const result = await sweepPendingPayments(new Date());

    expect(result).toEqual({
      scanned: 1,
      activated: 1,
      pending: 0,
      failed: 0,
      skipped: 0,
    });
    expect(provider.getPayment).toHaveBeenCalledWith("provider-payment-1");

    const subscription = await subscriptionRow();
    expect(subscription.status).toBe("active");
    expect((await paymentRow(paymentId)).status).toBe("succeeded");
    await expect(hasProAccess(userId)).resolves.toBe(true);
  });

  it("skips a payment inside the grace window", async () => {
    await seedCheckout();

    const result = await sweepPendingPayments(new Date());

    expect(result.scanned).toBe(0);
    expect(provider.getPayment).not.toHaveBeenCalled();
  });

  it("logs a failure and keeps the row pending for a later pass", async () => {
    await seedCheckout({
      updatedAt: new Date(Date.now() - 5 * 60_000),
    });
    provider.getPayment.mockRejectedValue(
      new GatewayError({
        kind: "network",
        message: "down",
        retryable: true,
      }),
    );

    const result = await sweepPendingPayments(new Date());

    expect(result).toEqual({
      scanned: 1,
      activated: 0,
      pending: 0,
      failed: 0,
      skipped: 1,
    });
    expect((await subscriptionRow()).status).toBe("incomplete");
  });

  it("does nothing when the shop is unconfigured", async () => {
    delete process.env.YOOKASSA_SHOP_ID;

    const result = await runBillingTick();

    expect(result).toEqual({ ran: false, reason: "unconfigured" });
    expect(provider.getPayment).not.toHaveBeenCalled();
  });
});

describe("scheduler latch", () => {
  it("starts one interval and never a second", () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    ensureBillingScheduler();
    ensureBillingScheduler();

    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    stopBillingScheduler();
    vi.useRealTimers();
  });
});
