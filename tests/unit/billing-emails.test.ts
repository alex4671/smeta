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
  createRenewalPayment: vi.fn<(input: unknown) => Promise<unknown>>(),
}));

vi.mock("../../app/lib/email/send-template.server", () => mail);

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...gateway };
});

import type { Session } from "../../app/lib/auth/auth.server";
import type { ProviderPayment } from "../../app/lib/billing/gateway.server";
import { formatRuDate } from "../../app/lib/utils/dates";
import { proMonthly } from "./billing-fixtures";

const DAY_MS = 24 * 60 * 60 * 1000;
const userId = "user-1";
const otherUserId = "user-2";
const appUrl = "https://app.example.com";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let applyProviderPayment: (typeof import("../../app/lib/billing/activation.server"))["applyProviderPayment"];
let sendSubscriptionStartedEmail: (typeof import("../../app/lib/billing/billing-emails.server"))["sendSubscriptionStartedEmail"];
let sendChargeSucceededEmail: (typeof import("../../app/lib/billing/billing-emails.server"))["sendChargeSucceededEmail"];
let sendChargeFailedEmail: (typeof import("../../app/lib/billing/billing-emails.server"))["sendChargeFailedEmail"];
let sendUpcomingChargeNotices: (typeof import("../../app/lib/billing/billing-emails.server"))["sendUpcomingChargeNotices"];
let sendSubscriptionCancelledEmail: (typeof import("../../app/lib/billing/billing-emails.server"))["sendSubscriptionCancelledEmail"];
let sendSubscriptionSuspendedEmail: (typeof import("../../app/lib/billing/billing-emails.server"))["sendSubscriptionSuspendedEmail"];
let settleSubscriptions: (typeof import("../../app/lib/billing/subscription.server"))["settleSubscriptions"];
let getSubscriptionForUser: (typeof import("../../app/lib/billing/subscription.server"))["getSubscriptionForUser"];
let runRenewalTick: (typeof import("../../app/lib/billing/renewals.server"))["runRenewalTick"];
let runBillingAction: (typeof import("../../app/lib/billing/checkout.server"))["runBillingAction"];
let renderTemplate: (typeof import("../../app/lib/email/templates.server"))["renderTemplate"];

type Sent = {
  template: string;
  to: string;
  props: Record<string, unknown>;
  idempotencyKey?: string;
};

function sent(template: string): Sent[] {
  return mail.sendTemplateEmail.mock.calls
    .map(([options]) => options as Sent)
    .filter((options) => options.template === template);
}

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

const session = {
  user: {
    id: userId,
    email: "ada@example.com",
    name: "Ada",
    emailVerified: false,
  },
  session: { token: "session-token" },
} as unknown as Session;

function form(values: Record<string, string>): FormData {
  const formData = new FormData();

  for (const [key, value] of Object.entries(values)) {
    formData.set(key, value);
  }

  return formData;
}

function request(): Request {
  return new Request("http://localhost/billing", {
    method: "POST",
    headers: {
      "user-agent": "vitest",
      "x-forwarded-for": "203.0.113.10",
    },
  });
}

async function seedUser(id: string, email = id + "@example.com") {
  await db.insert(schema.user).values({
    id,
    name: id,
    email,
    emailVerified: false,
  });
}

type SeedSubscription = {
  userId?: string;
  status?:
    | "incomplete"
    | "active"
    | "past_due"
    | "suspended"
    | "rebind_required"
    | "canceled";
  currentPeriodStart?: Date | null;
  currentPeriodEnd?: Date | null;
  periodIndex?: number;
  cancelAtPeriodEnd?: boolean;
  paymentMethodId?: string | null;
  cardLast4?: string | null;
  isTest?: boolean;
  retryCount?: number;
  nextRetryAt?: Date | null;
  lastFailureReason?: string | null;
  canceledAt?: Date | null;
  amountMinor?: number;
};

async function seedSubscription(
  values: SeedSubscription = {},
): Promise<typeof billingSchema.subscription.$inferSelect> {
  const now = new Date();
  const row = {
    id: randomUUID(),
    userId: values.userId ?? userId,
    planId: "pro-monthly",
    status: values.status ?? "active",
    amountMinor: values.amountMinor ?? 49_000,
    currency: "RUB",
    interval: "month" as const,
    intervalMonths: 1,
    currentPeriodStart:
      values.currentPeriodStart === undefined
        ? new Date(now.getTime() - 20 * DAY_MS)
        : values.currentPeriodStart,
    currentPeriodEnd:
      values.currentPeriodEnd === undefined
        ? new Date(now.getTime() + 10 * DAY_MS)
        : values.currentPeriodEnd,
    periodIndex: values.periodIndex ?? 0,
    cancelAtPeriodEnd: values.cancelAtPeriodEnd ?? false,
    paymentMethodId:
      values.paymentMethodId === undefined
        ? "method-1"
        : values.paymentMethodId,
    cardLast4: values.cardLast4 === undefined ? "4242" : values.cardLast4,
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    consentId: null,
    pendingPlanId: null,
    retryCount: values.retryCount ?? 0,
    nextRetryAt: values.nextRetryAt ?? null,
    lastFailureReason: values.lastFailureReason ?? null,
    renewalClaimedAt: null,
    isTest: values.isTest ?? false,
    canceledAt: values.canceledAt ?? null,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(billingSchema.subscription).values(row);

  return row;
}

async function seedPayment(values: {
  subscriptionId: string;
  userId?: string;
  kind?: "initial" | "renewal";
  periodIndex?: number;
  attempt?: number;
  status?: "pending" | "succeeded" | "canceled" | "failed";
  amountMinor?: number;
  failureReason?: string | null;
  providerPaymentId?: string | null;
  isTest?: boolean;
}): Promise<typeof billingSchema.payment.$inferSelect> {
  const now = new Date();
  const id = randomUUID();
  const row = {
    id,
    userId: values.userId ?? userId,
    subscriptionId: values.subscriptionId,
    kind: values.kind ?? "initial",
    periodIndex: values.periodIndex ?? 0,
    attempt: values.attempt ?? 1,
    providerPaymentId: values.providerPaymentId ?? null,
    planId: null,
    promoCodeId: null,
    idempotencyKey: "test:" + id,
    status: values.status ?? "pending",
    amountMinor: values.amountMinor ?? 49_000,
    currency: "RUB",
    confirmationUrl: null,
    isTest: values.isTest ?? false,
    cancellationParty: null,
    cancellationReason: null,
    failureReason: values.failureReason ?? null,
    receiptState: "none" as const,
    createdAt: now,
    updatedAt: now,
    settledAt: null,
  };

  await db.insert(billingSchema.payment).values(row);

  return row;
}

async function seedConsent(subscriptionId: string, documentVersion: string) {
  await db.insert(billingSchema.consent).values({
    id: randomUUID(),
    userId,
    subscriptionId,
    kind: "autopayment",
    documentVersion,
    wordingHash: "wording-hash",
    amountMinor: 49_000,
    currency: "RUB",
    period: "1 месяц",
    acceptedAt: new Date(),
  });
}

async function seedCheckout() {
  const subscriptionRow = await seedSubscription({
    status: "incomplete",
    currentPeriodStart: null,
    currentPeriodEnd: null,
    paymentMethodId: null,
    cardLast4: null,
  });
  const paymentRow = await seedPayment({
    subscriptionId: subscriptionRow.id,
    kind: "initial",
    providerPaymentId: "provider-payment-1",
  });

  return { subscriptionId: subscriptionRow.id, paymentId: paymentRow.id };
}

function iso(date: Date | null | undefined): string {
  if (!date) throw new Error("expected a date");
  return formatRuDate(date);
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");

  applyProviderPayment = (
    await import("../../app/lib/billing/activation.server")
  ).applyProviderPayment;

  const emails = await import("../../app/lib/billing/billing-emails.server");
  sendSubscriptionStartedEmail = emails.sendSubscriptionStartedEmail;
  sendChargeSucceededEmail = emails.sendChargeSucceededEmail;
  sendChargeFailedEmail = emails.sendChargeFailedEmail;
  sendUpcomingChargeNotices = emails.sendUpcomingChargeNotices;
  sendSubscriptionCancelledEmail = emails.sendSubscriptionCancelledEmail;
  sendSubscriptionSuspendedEmail = emails.sendSubscriptionSuspendedEmail;

  const subscriptions =
    await import("../../app/lib/billing/subscription.server");
  settleSubscriptions = subscriptions.settleSubscriptions;
  getSubscriptionForUser = subscriptions.getSubscriptionForUser;

  runRenewalTick = (await import("../../app/lib/billing/renewals.server"))
    .runRenewalTick;
  runBillingAction = (await import("../../app/lib/billing/checkout.server"))
    .runBillingAction;
  renderTemplate = (await import("../../app/lib/email/templates.server"))
    .renderTemplate;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  mail.sendTemplateEmail.mockReset();
  mail.sendTemplateEmail.mockResolvedValue({});
  gateway.createRenewalPayment.mockReset();

  vi.stubEnv("NIGHTMAIL_API_KEY", "test-key");
  vi.stubEnv("NIGHTMAIL_FROM_EMAIL", "hello@example.com");
  vi.stubEnv("BETTER_AUTH_URL", appUrl);
  delete process.env.BILLING_PRE_CHARGE_NOTICE_DAYS;
  delete process.env.BILLING_DUNNING_DAYS;
  delete process.env.BILLING_RETRY_DELAYS_HOURS;
  delete process.env.BILLING_ALLOW_TEST_PAYMENTS;
  process.env.BILLING_RENEWALS_ENABLED = "false";
  delete process.env.YOOKASSA_SHOP_ID;
  delete process.env.YOOKASSA_SECRET_KEY;

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);

  await seedUser(userId, "ada@example.com");
  await seedUser(otherUserId, "grace@example.com");
  await seedUser("user-3");
  await seedUser("user-4");
  await seedUser("user-5");
  await seedUser("user-6");
  await seedUser("user-7");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("subscription started", () => {
  it("sends once when activation repeats and restates the whole purchase", async () => {
    const { subscriptionId, paymentId } = await seedCheckout();

    // A consent recorded at checkout is the version the payer actually saw.
    await seedConsent(subscriptionId, "2025-01-05");

    await applyProviderPayment(paymentId, providerPayment());
    await applyProviderPayment(paymentId, providerPayment());

    const started = sent("subscription-started");

    expect(started).toHaveLength(1);
    expect(started[0].to).toBe("ada@example.com");
    expect(started[0].idempotencyKey).toMatch(/^billing-started-[0-9a-f]{64}$/);
    expect(started[0].props).toMatchObject({
      planName: proMonthly.name,
      priceLabel: "490 ₽",
      intervalLabel: "1 месяц",
      cancellationUrl: appUrl + "/billing",
      consentVersion: "2025-01-05",
    });

    const row = await getSubscriptionForUser(userId);

    expect(started[0].props.periodStart).toBe(iso(row?.currentPeriodStart));
    expect(started[0].props.periodEnd).toBe(iso(row?.currentPeriodEnd));
    expect(started[0].props.nextChargeDate).toBe(iso(row?.currentPeriodEnd));
  });

  it("sends the charge confirmation for the initial payment and not for a renewal", async () => {
    const { paymentId } = await seedCheckout();

    await applyProviderPayment(paymentId, providerPayment());

    expect(sent("charge-succeeded")).toHaveLength(1);

    const renewalSubscription = await seedSubscription({
      userId: otherUserId,
      currentPeriodEnd: new Date(Date.now() - DAY_MS),
    });
    const renewalPayment = await seedPayment({
      userId: otherUserId,
      subscriptionId: renewalSubscription.id,
      kind: "renewal",
      periodIndex: 1,
      providerPaymentId: "provider-renewal-1",
    });

    const outcome = await applyProviderPayment(
      renewalPayment.id,
      providerPayment({ id: "provider-renewal-1", paymentMethod: null }),
    );

    expect(outcome.status).toBe("active");
    expect(sent("subscription-started")).toHaveLength(1);
    expect(sent("charge-succeeded")).toHaveLength(2);

    const renewalSend = sent("charge-succeeded")[1];

    expect(renewalSend.props).toMatchObject({
      amountLabel: "490 ₽",
      cardLast4: "4242",
    });
    const renewed = await getSubscriptionForUser(otherUserId);

    expect(renewed?.periodIndex).toBe(1);
    expect(renewalSend.props.nextChargeDate).toBe(
      iso(renewed?.currentPeriodEnd),
    );
  });
});

describe("upcoming charge", () => {
  it("warns only the subscriptions whose charge is due soon, once per period", async () => {
    const now = new Date();
    const dueSoon = await seedSubscription({
      currentPeriodEnd: new Date(now.getTime() + 2 * DAY_MS),
    });
    await seedSubscription({
      userId: otherUserId,
      currentPeriodEnd: new Date(now.getTime() + 10 * DAY_MS),
    });
    await seedSubscription({
      userId: "user-3",
      currentPeriodEnd: new Date(now.getTime() - 1_000),
    });
    await seedSubscription({
      userId: "user-4",
      currentPeriodEnd: new Date(now.getTime() + DAY_MS),
      cancelAtPeriodEnd: true,
    });
    await seedSubscription({
      userId: "user-5",
      currentPeriodEnd: new Date(now.getTime() + DAY_MS),
      isTest: true,
    });
    await seedSubscription({
      userId: "user-6",
      currentPeriodEnd: new Date(now.getTime() + DAY_MS),
      paymentMethodId: null,
    });

    const first = await sendUpcomingChargeNotices(now);

    expect(first).toEqual({ considered: 1, sent: 1, skipped: 0 });
    expect(sent("upcoming-charge")).toHaveLength(1);
    expect(sent("upcoming-charge")[0].props).toMatchObject({
      planName: proMonthly.name,
      amountLabel: "490 ₽",
      chargeDate: iso(dueSoon.currentPeriodEnd),
      cardLast4: "4242",
      manageUrl: appUrl + "/billing",
    });

    // A second tick inside the same lead time is the same event.
    const second = await sendUpcomingChargeNotices(now);

    expect(second).toEqual({ considered: 1, sent: 0, skipped: 1 });
    expect(sent("upcoming-charge")).toHaveLength(1);
  });
});

describe("charge failed", () => {
  it("states the decline and the next attempt, once per payment attempt", async () => {
    const row = await seedSubscription({
      status: "past_due",
      lastFailureReason: "insufficient_funds",
      nextRetryAt: new Date(Date.now() + DAY_MS),
    });
    const attempt = await seedPayment({
      subscriptionId: row.id,
      kind: "renewal",
      periodIndex: 1,
      status: "failed",
      failureReason: "insufficient_funds",
    });

    const outcome = {
      status: "past_due" as const,
      retryCount: 1,
      nextRetryAt: new Date(Date.now() + DAY_MS),
    };

    await sendChargeFailedEmail(row, attempt, outcome);
    await sendChargeFailedEmail(row, attempt, outcome);

    const failed = sent("charge-failed");

    expect(failed).toHaveLength(1);
    expect(failed[0].props).toMatchObject({
      amountLabel: "490 ₽",
      reason: "Платёж отклонён из-за недостатка средств.",
      nextAttemptDate: iso(outcome.nextRetryAt),
      actionRequired: false,
      billingUrl: appUrl + "/billing",
    });
  });

  it("asks for a new card when the decline is permanent", async () => {
    const row = await seedSubscription({
      status: "rebind_required",
      lastFailureReason: "card_expired",
      cardLast4: null,
    });
    const attempt = await seedPayment({
      subscriptionId: row.id,
      kind: "renewal",
      periodIndex: 1,
      status: "failed",
      failureReason: "card_expired",
    });

    await sendChargeFailedEmail(row, attempt, {
      status: "rebind_required",
      retryCount: 1,
      nextRetryAt: null,
    });

    expect(sent("charge-failed")[0].props).toMatchObject({
      reason: "Срок действия сохранённой карты истёк.",
      nextAttemptDate: null,
      actionRequired: true,
    });
  });
});

describe("cancellation", () => {
  it("states the end of the paid period and repeats once per cancellation", async () => {
    const row = await seedSubscription();

    await runBillingAction(
      request(),
      form({ intent: "cancel-at-period-end" }),
      session,
    );
    await runBillingAction(
      request(),
      form({ intent: "cancel-at-period-end" }),
      session,
    );

    const cancellation = sent("subscription-cancelled");

    expect(cancellation).toHaveLength(1);
    expect(cancellation[0].props).toMatchObject({
      planName: proMonthly.name,
      endsAt: iso(row.currentPeriodEnd),
      manageUrl: appUrl + "/billing",
    });
  });

  it("states the moment access ended for an immediate cancellation", async () => {
    await seedSubscription();

    await runBillingAction(request(), form({ intent: "cancel-now" }), session);

    const cancellation = sent("subscription-cancelled");

    expect(cancellation).toHaveLength(1);
    expect(cancellation[0].props.endsAt).toBe(formatRuDate(new Date()));
  });

  it("sends the same notice when the card is removed", async () => {
    const row = await seedSubscription();

    const outcome = await runBillingAction(
      request(),
      form({ intent: "remove-card" }),
      session,
    );

    expect(outcome.type).toBe("result");

    const cancellation = sent("subscription-cancelled");

    expect(cancellation).toHaveLength(1);
    expect(cancellation[0].props).toMatchObject({
      planName: proMonthly.name,
      endsAt: iso(row.currentPeriodEnd),
      manageUrl: appUrl + "/billing",
    });
  });
});

describe("suspension", () => {
  it("is sent when the clock ends access, once", async () => {
    const now = new Date();
    const row = await seedSubscription({
      status: "past_due",
      currentPeriodEnd: new Date(now.getTime() - 8 * DAY_MS),
      lastFailureReason: "insufficient_funds",
      nextRetryAt: new Date(now.getTime() - DAY_MS),
    });

    await settleSubscriptions(now);
    await settleSubscriptions(now);

    const suspended = sent("subscription-suspended");

    expect(suspended).toHaveLength(1);
    expect(suspended[0].props).toMatchObject({
      planName: proMonthly.name,
      reason: "Платёж отклонён из-за недостатка средств.",
      endedAt: iso(row.currentPeriodEnd),
      restartUrl: appUrl + "/billing",
    });
  });

  it("follows an exhausted retry ladder with the failure notice", async () => {
    process.env.YOOKASSA_SHOP_ID = "shop-1";
    process.env.YOOKASSA_SECRET_KEY = "secret-1";
    process.env.BILLING_RENEWALS_ENABLED = "true";

    gateway.createRenewalPayment.mockResolvedValue(
      providerPayment({
        id: "provider-renewal-1",
        status: "canceled",
        paid: false,
        paymentMethod: null,
        cancellation: { party: "yookassa", reason: "insufficient_funds" },
      }),
    );

    const row = await seedSubscription({
      status: "past_due",
      retryCount: 3,
      nextRetryAt: new Date(Date.now() - 1_000),
      currentPeriodEnd: new Date(Date.now() - DAY_MS),
    });

    const result = await runRenewalTick(new Date());

    expect(result.failed).toBe(1);
    expect(sent("charge-failed")).toHaveLength(1);
    expect(sent("charge-failed")[0].props).toMatchObject({
      actionRequired: true,
    });
    expect(sent("subscription-suspended")).toHaveLength(1);
    expect(sent("subscription-suspended")[0].props.endedAt).toBe(
      iso(row.currentPeriodEnd),
    );

    const after = await getSubscriptionForUser(userId);

    expect(after?.status).toBe("suspended");
    // A later tick finds nothing due, so neither notice repeats.
    await runRenewalTick(new Date());
    expect(sent("charge-failed")).toHaveLength(1);
    expect(sent("subscription-suspended")).toHaveLength(1);
  });
});

describe("mail safety", () => {
  it("logs a failed send without throwing or rolling back the payment", async () => {
    mail.sendTemplateEmail.mockRejectedValue(new Error("provider down"));
    const log = vi.spyOn(console, "info").mockImplementation(() => {});

    const { paymentId } = await seedCheckout();

    const outcome = await applyProviderPayment(paymentId, providerPayment());

    expect(outcome.status).toBe("active");
    expect(mail.sendTemplateEmail).toHaveBeenCalled();

    const row = await getSubscriptionForUser(userId);

    expect(row?.status).toBe("active");
    expect(row?.currentPeriodEnd).not.toBeNull();

    const [paymentRow] = await db
      .select()
      .from(billingSchema.payment)
      .where(eq(billingSchema.payment.id, paymentId));

    expect(paymentRow.status).toBe("succeeded");

    const failedLog = log.mock.calls
      .map(([line]) => String(line))
      .find((line) => line.includes('"event":"mail.failed"'));

    expect(failedLog).toBeDefined();
  });

  it("sends nothing and throws nothing when Nightmail is unconfigured", async () => {
    vi.unstubAllEnvs();
    delete process.env.NIGHTMAIL_API_KEY;
    delete process.env.NIGHTMAIL_FROM_EMAIL;

    const row = await seedSubscription();
    const attempt = await seedPayment({
      subscriptionId: row.id,
      kind: "renewal",
      periodIndex: 1,
      status: "failed",
    });

    await expect(sendSubscriptionStartedEmail(row, attempt)).resolves.toBe(
      false,
    );
    await expect(sendChargeSucceededEmail(row, attempt)).resolves.toBe(false);
    await expect(
      sendChargeFailedEmail(row, attempt, {
        status: "rebind_required",
        retryCount: 1,
        nextRetryAt: null,
      }),
    ).resolves.toBe(false);
    await expect(sendSubscriptionCancelledEmail(row, new Date())).resolves.toBe(
      false,
    );
    await expect(sendSubscriptionSuspendedEmail(row, new Date())).resolves.toBe(
      false,
    );
    await expect(sendUpcomingChargeNotices(new Date())).resolves.toEqual({
      considered: 0,
      sent: 0,
      skipped: 0,
    });

    expect(mail.sendTemplateEmail).not.toHaveBeenCalled();
  });
});

describe("links", () => {
  it("uses the configured origin for every message, never the request", async () => {
    const row = await seedSubscription({
      lastFailureReason: "insufficient_funds",
    });
    await seedConsent(row.id, "2025-01-05");
    const attempt = await seedPayment({
      subscriptionId: row.id,
      kind: "renewal",
      periodIndex: 1,
      status: "failed",
      failureReason: "insufficient_funds",
    });

    // The notice path needs one subscription inside its lead time.
    await seedSubscription({
      userId: otherUserId,
      currentPeriodEnd: new Date(Date.now() + DAY_MS),
    });

    await sendSubscriptionStartedEmail(row, attempt);
    await sendChargeSucceededEmail({ ...row, cardLast4: "4242" }, attempt);
    await sendChargeFailedEmail(row, attempt, {
      status: "past_due",
      retryCount: 1,
      nextRetryAt: new Date(),
    });
    await sendSubscriptionCancelledEmail(row, row.currentPeriodEnd!);
    await sendSubscriptionSuspendedEmail(row, new Date());
    await sendUpcomingChargeNotices(new Date());

    const urls = mail.sendTemplateEmail.mock.calls.flatMap(([options]) => {
      const props = (options as Sent).props;

      return Object.entries(props)
        .filter(([key]) => key.endsWith("Url"))
        .map(([, value]) => String(value));
    });

    expect(urls.length).toBeGreaterThanOrEqual(6);

    for (const url of urls) {
      expect(url).toMatch(/^https:\/\/app\.example\.com\//);
    }
  });
});

describe("templates", () => {
  it("renders every billing message with its facts", async () => {
    const started = await renderTemplate("subscription-started", {
      planName: "Про",
      priceLabel: "490 ₽",
      intervalLabel: "1 месяц",
      periodStart: "30.11.2026",
      periodEnd: "30.12.2026",
      nextChargeDate: "30.12.2026",
      cancellationUrl: appUrl + "/billing",
      consentVersion: "2026-11-30",
    });

    expect(started.subject).toBe("Подписка Про активна");
    expect(started.text).toContain("490 ₽");
    expect(started.text).toContain("30.12.2026");
    expect(started.text).toContain("30.11.2026");
    expect(started.text).toContain(appUrl + "/billing");

    const succeeded = await renderTemplate("charge-succeeded", {
      planName: "Про",
      amountLabel: "490 ₽",
      chargedOn: "30.11.2026",
      periodStart: "30.11.2026",
      periodEnd: "30.12.2026",
      nextChargeDate: "30.12.2026",
      cardLast4: "4242",
      billingUrl: appUrl + "/billing",
    });

    expect(succeeded.subject).toBe("Платёж 490 ₽ получен");
    expect(succeeded.text).toContain("оканчивающейся на 4242");

    const failed = await renderTemplate("charge-failed", {
      planName: "Про",
      amountLabel: "490 ₽",
      reason: "Срок действия сохранённой карты истёк.",
      nextAttemptDate: null,
      actionRequired: true,
      billingUrl: appUrl + "/billing",
    });

    expect(failed.text).toContain("Срок действия сохранённой карты истёк.");
    expect(failed.text).toContain("Добавить новую карту");

    const upcoming = await renderTemplate("upcoming-charge", {
      planName: "Про",
      amountLabel: "490 ₽",
      chargeDate: "30.12.2026",
      cardLast4: "4242",
      manageUrl: appUrl + "/billing",
    });

    expect(upcoming.subject).toBe("490 ₽ будет списано 30.12.2026");

    const cancelled = await renderTemplate("subscription-cancelled", {
      planName: "Про",
      endsAt: "30.12.2026",
      manageUrl: appUrl + "/billing",
    });

    expect(cancelled.text).toContain("закончится 30.12.2026");

    const suspended = await renderTemplate("subscription-suspended", {
      planName: "Про",
      reason: "Срок действия сохранённой карты истёк.",
      endedAt: "30.12.2026",
      restartUrl: appUrl + "/billing",
    });

    expect(suspended.text).toContain("закончился 30.12.2026");
  });
});
