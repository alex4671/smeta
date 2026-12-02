process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeEach, beforeAll, describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({
  createInitialPayment: vi.fn<() => Promise<unknown>>(),
  getPayment: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../app/lib/billing/gateway.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/billing/gateway.server")
    >();

  return { ...actual, ...provider };
});

import type { Session } from "../../app/lib/auth/auth.server";
import * as legalIndexRoute from "../../app/routes/legal._index";
import * as autopaymentConsentRoute from "../../app/routes/legal.consents.autopayment";
import * as personalDataConsentRoute from "../../app/routes/legal.consents.personal-data";
import * as offerRoute from "../../app/routes/legal.offer";
import * as privacyRoute from "../../app/routes/legal.privacy";
import * as refundsRoute from "../../app/routes/legal.refunds";
import { LEGAL_FOOTER_LINKS } from "../../app/components/SiteFooter";
import {
  SIGNUP_CONSENT_ERROR,
  signupConsentError,
} from "../../app/lib/legal/consent";
import { LEGAL_DOCUMENT_VERSION } from "../../app/lib/legal/version";
import { proMonthly, providerAmount } from "./billing-fixtures";

const userId = "user-legal";

const session = {
  user: {
    id: userId,
    email: "legal@example.com",
    name: "Legal",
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

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");
let estimatesSchema: typeof import("../../app/lib/db/estimates-schema");
let runBillingAction: (typeof import("../../app/lib/billing/checkout.server"))["runBillingAction"];
let recordSignupConsent: (typeof import("../../app/lib/legal/signup-consent.server"))["recordSignupConsent"];
let buildAccountExport: (typeof import("../../app/lib/legal/export.server"))["buildAccountExport"];

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  runBillingAction = (await import("../../app/lib/billing/checkout.server"))
    .runBillingAction;
  recordSignupConsent = (
    await import("../../app/lib/legal/signup-consent.server")
  ).recordSignupConsent;
  buildAccountExport = (await import("../../app/lib/legal/export.server"))
    .buildAccountExport;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.YOOKASSA_SHOP_ID = "shop-1";
  process.env.YOOKASSA_SECRET_KEY = "secret-1";
  delete process.env.BILLING_FISCAL_MODE;
  delete process.env.BILLING_TERMS_VERSION;

  provider.createInitialPayment.mockReset();
  provider.getPayment.mockReset();

  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(schema.user);

  await db.insert(schema.user).values({
    id: userId,
    name: "Legal",
    email: "legal@example.com",
    emailVerified: false,
  });
});

const publicLegalRoutes = {
  "legal index": legalIndexRoute,
  offer: offerRoute,
  privacy: privacyRoute,
  refunds: refundsRoute,
  "personal-data consent": personalDataConsentRoute,
  "autopayment consent": autopaymentConsentRoute,
} as const;

describe("public legal pages", () => {
  for (const [name, route] of Object.entries(publicLegalRoutes)) {
    it(`serves ${name} without a session and marks it noindex`, async () => {
      const data = await route.loader();

      expect(data).toMatchObject({ version: LEGAL_DOCUMENT_VERSION });
      expect(route.meta()).toContainEqual({
        name: "robots",
        content: "noindex, nofollow",
      });
    });
  }

  it("links every legal document from the footer", () => {
    const hrefs = LEGAL_FOOTER_LINKS.map((link) => link.href);

    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/legal/offer",
        "/legal/privacy",
        "/legal/refunds",
        "/legal/consents/personal-data",
        "/legal/consents/autopayment",
      ]),
    );
  });
});

describe("consent version", () => {
  it("records the current document version on both checkout consents", async () => {
    provider.createInitialPayment.mockResolvedValue({
      id: "provider-payment-legal",
      status: "pending",
      paid: false,
      test: false,
      amount: { value: providerAmount(proMonthly), currency: "RUB" },
      confirmationUrl: "https://pay.test/legal",
      paymentMethod: null,
      cancellation: null,
      createdAt: null,
    });

    const outcome = await runBillingAction(
      request(),
      form({ intent: "checkout", planId: "pro-monthly", consent: "yes" }),
      session,
    );

    expect(outcome).toMatchObject({
      type: "result",
      status: 200,
      data: { confirmationUrl: "https://pay.test/legal" },
    });

    const consents = await db.select().from(billingSchema.consent);

    expect(consents).toHaveLength(2);
    expect(
      consents.every((row) => row.documentVersion === LEGAL_DOCUMENT_VERSION),
    ).toBe(true);
    expect(new Set(consents.map((row) => row.kind))).toEqual(
      new Set(["autopayment", "personal-data"]),
    );
  });

  it("refuses checkout when the consent box is absent", async () => {
    const outcome = await runBillingAction(
      request(),
      form({ intent: "checkout", planId: "pro-monthly" }),
      session,
    );

    expect(outcome).toMatchObject({ type: "result", status: 400 });
    expect(provider.createInitialPayment).not.toHaveBeenCalled();
    await expect(db.select().from(billingSchema.payment)).resolves.toHaveLength(
      0,
    );
    await expect(db.select().from(billingSchema.consent)).resolves.toHaveLength(
      0,
    );
  });

  it("records signup personal-data consent without a subscription", async () => {
    await recordSignupConsent(userId, request());

    const [row] = await db.select().from(billingSchema.consent);

    expect(row).toMatchObject({
      kind: "personal-data",
      subscriptionId: null,
      amountMinor: null,
      currency: null,
      documentVersion: LEGAL_DOCUMENT_VERSION,
    });
    expect(row.wordingHash).toHaveLength(64);
  });

  it("demands an explicit signup consent", () => {
    expect(signupConsentError(form({}))).toBe(SIGNUP_CONSENT_ERROR);
    expect(signupConsentError(form({ consent: "no" }))).toBe(
      SIGNUP_CONSENT_ERROR,
    );
    expect(signupConsentError(form({ consent: "yes" }))).toBeNull();
  });
});

describe("account data export", () => {
  it("exports the account, estimates and billing without card tokens", async () => {
    const now = new Date();
    const estimateId = randomUUID();
    const sectionId = randomUUID();

    await db.insert(estimatesSchema.contractorProfile).values({
      id: randomUUID(),
      userId,
      displayName: "Бригада Legal",
      phone: "+7 900 000-00-00",
    });
    await db.insert(estimatesSchema.estimate).values({
      id: estimateId,
      userId,
      title: "Ремонт кухни",
      clientName: "Заказчик",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(estimatesSchema.estimateSection).values({
      id: sectionId,
      estimateId,
      title: "Стены",
      position: 0,
    });
    await db.insert(estimatesSchema.estimateItem).values({
      id: randomUUID(),
      sectionId,
      name: "Штукатурка",
      unit: "м²",
      quantityMilli: 12_000,
      unitPriceMinor: 50_000,
      position: 0,
    });
    await db.insert(billingSchema.subscription).values({
      id: randomUUID(),
      userId,
      planId: proMonthly.id,
      status: "active",
      amountMinor: proMonthly.amountMinor,
      currency: "RUB",
      interval: "month",
      intervalMonths: 1,
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 86_400_000),
      periodIndex: 0,
      paymentMethodId: "pm_secret_token",
      cardLast4: "4242",
      cardBrand: "visa",
      cardExpiryMonth: 12,
      cardExpiryYear: 2030,
      retryCount: 0,
      isTest: false,
      createdAt: now,
      updatedAt: now,
    });

    const payload = await buildAccountExport(userId);

    expect(payload.account).toMatchObject({
      id: userId,
      email: "legal@example.com",
    });
    expect(payload.profile).toMatchObject({ displayName: "Бригада Legal" });
    expect(payload.estimates).toHaveLength(1);
    expect(payload.estimates[0]).toMatchObject({
      title: "Ремонт кухни",
      sections: [
        {
          title: "Стены",
          items: [expect.objectContaining({ name: "Штукатурка" })],
        },
      ],
    });
    expect(payload.billing.subscription).toMatchObject({
      planId: proMonthly.id,
      cardLast4: "4242",
    });
    expect(JSON.stringify(payload)).not.toContain("pm_secret_token");
  });
});
