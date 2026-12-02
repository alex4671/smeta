process.env.DATABASE_URL = ":memory:";

import { describe, expect, it } from "vitest";

import {
  decideCheckoutPreparation,
  type CheckoutPreparation,
} from "../../app/lib/billing/checkout.server";
import { proAnnual as annual, proMonthly as monthly } from "./billing-fixtures";
import type {
  PaymentRow,
  SubscriptionRow,
} from "../../app/lib/billing/subscription.server";

const now = new Date("2026-05-01T10:00:00.000Z");

function subscriptionRow(
  overrides: Partial<SubscriptionRow> = {},
): SubscriptionRow {
  return {
    id: "subscription-1",
    userId: "user-1",
    planId: "pro-monthly",
    status: "incomplete",
    amountMinor: monthly.amountMinor,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    paymentMethodId: null,
    cardLast4: null,
    cardBrand: null,
    cardExpiryMonth: null,
    cardExpiryYear: null,
    consentId: null,
    retryCount: 0,
    nextRetryAt: null,
    lastFailureReason: null,
    renewalClaimedAt: null,
    isTest: false,
    canceledAt: null,
    createdAt: new Date("2026-04-01T00:00:00.000Z"),
    updatedAt: new Date("2026-04-01T00:00:00.000Z"),
    ...overrides,
  };
}

function paymentRow(overrides: Partial<PaymentRow> = {}): PaymentRow {
  return {
    id: "payment-1",
    userId: "user-1",
    subscriptionId: "subscription-1",
    kind: "initial",
    periodIndex: 0,
    attempt: 1,
    providerPaymentId: null,
    idempotencyKey: "checkout:payment-1",
    status: "pending",
    amountMinor: monthly.amountMinor,
    currency: "RUB",
    confirmationUrl: null,
    isTest: false,
    cancellationParty: null,
    cancellationReason: null,
    failureReason: null,
    receiptState: "none",
    createdAt: now,
    updatedAt: now,
    settledAt: null,
    ...overrides,
  };
}

function decide(
  input: Partial<Parameters<typeof decideCheckoutPreparation>[0]>,
): CheckoutPreparation {
  return decideCheckoutPreparation({
    current: null,
    pending: null,
    plan: monthly,
    ...input,
  });
}

describe("checkout preparation decision", () => {
  it("refuses an active subscription even with a matching pending attempt", () => {
    const current = subscriptionRow({ status: "active" });
    const pending = paymentRow();

    const preparation = decide({ current, pending });

    expect(preparation).toEqual({ kind: "active", subscription: current });
  });

  it("refuses an active subscription even when a provider page was proved terminal", () => {
    const current = subscriptionRow({ status: "active" });

    const preparation = decide({
      current,
      pending: paymentRow(),
      abandonPaymentId: "payment-1",
    });

    expect(preparation.kind).toBe("active");
  });

  it("reuses a matching pending attempt that never reached the provider", () => {
    const current = subscriptionRow();
    const pending = paymentRow();

    const preparation = decide({ current, pending });

    expect(preparation).toEqual({
      kind: "reusable",
      subscription: current,
      payment: pending,
    });
  });

  it("reuses a matching pending attempt that has a provider id but no page", () => {
    const current = subscriptionRow();
    const pending = paymentRow({ providerPaymentId: "provider-1" });

    const preparation = decide({ current, pending });

    expect(preparation.kind).toBe("reusable");
  });

  it("asks for provider verification when the pending attempt has a page", () => {
    const current = subscriptionRow();
    const pending = paymentRow({
      providerPaymentId: "provider-1",
      confirmationUrl: "https://pay.test/1",
    });

    const preparation = decide({ current, pending });

    expect(preparation).toEqual({
      kind: "needs_provider_verification",
      subscription: current,
      payment: pending,
      confirmationUrl: "https://pay.test/1",
    });
  });

  it("abandons the exact attempt the caller proved terminal", () => {
    const current = subscriptionRow();
    const pending = paymentRow({
      providerPaymentId: "provider-1",
      confirmationUrl: "https://pay.test/1",
    });

    const preparation = decide({
      current,
      pending,
      abandonPaymentId: pending.id,
    });

    expect(preparation).toEqual({
      kind: "abandon_and_replace",
      subscription: current,
      payment: pending,
    });
  });

  it("starts fresh for a payer with no subscription at all", () => {
    const preparation = decide({});

    expect(preparation).toEqual({
      kind: "fresh",
      subscription: null,
      supersede: null,
    });
  });

  it("starts fresh for an incomplete subscription with no pending attempt", () => {
    const current = subscriptionRow();

    const preparation = decide({ current });

    expect(preparation).toEqual({
      kind: "fresh",
      subscription: current,
      supersede: null,
    });
  });

  it("supersedes a pending attempt created for another plan", () => {
    const current = subscriptionRow();
    const pending = paymentRow();

    const preparation = decide({ current, pending, plan: annual });

    expect(preparation).toEqual({
      kind: "fresh",
      subscription: current,
      supersede: pending,
    });
  });

  it("supersedes a pending attempt whose amount no longer matches the plan", () => {
    const current = subscriptionRow();
    const pending = paymentRow({ amountMinor: 39_000 });

    const preparation = decide({ current, pending });

    expect(preparation).toEqual({
      kind: "fresh",
      subscription: current,
      supersede: pending,
    });
  });

  it("keeps a newer reusable attempt when the caller abandons an older one", () => {
    const current = subscriptionRow();
    const pending = paymentRow({ id: "payment-newer" });

    const preparation = decide({
      current,
      pending,
      abandonPaymentId: "payment-older",
    });

    expect(preparation).toEqual({
      kind: "reusable",
      subscription: current,
      payment: pending,
    });
  });

  it("supersedes the newest attempt when the abandoned id belongs to another row", () => {
    const current = subscriptionRow();
    const pending = paymentRow({ id: "payment-newer" });

    const preparation = decide({
      current,
      pending,
      plan: annual,
      abandonPaymentId: "payment-older",
    });

    expect(preparation).toEqual({
      kind: "fresh",
      subscription: current,
      supersede: pending,
    });
  });

  it("starts fresh from past due so recovery can preserve the current access", () => {
    const current = subscriptionRow({
      status: "past_due",
      paymentMethodId: "method-old",
      currentPeriodEnd: new Date("2026-04-30T10:00:00.000Z"),
    });

    const preparation = decide({ current });

    expect(preparation).toEqual({
      kind: "fresh",
      subscription: current,
      supersede: null,
    });
  });
});
