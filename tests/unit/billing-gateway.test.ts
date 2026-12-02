import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createInitialPayment,
  createRefund,
  createRenewalPayment,
  GatewayError,
  getPayment,
  isAbandonedCheckoutPayment,
} from "../../app/lib/billing/gateway.server";

const API = "https://payments.test/v3";
const SHOP_ID = "shop-1";
const SECRET_KEY = "secret-1";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const paymentObject = {
  id: "provider-payment-1",
  status: "pending",
  paid: false,
  test: false,
  amount: { value: "490.00", currency: "RUB" },
  confirmation: { type: "redirect", confirmation_url: "https://pay.test/1" },
  payment_method: {
    id: "method-1",
    saved: true,
    card: {
      last4: "4242",
      expiry_month: "12",
      expiry_year: "2030",
      card_type: "Visa",
    },
  },
  created_at: "2026-11-30T10:00:00.000Z",
};

const fetchMock =
  vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

function lastRequest() {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  return {
    url: String(url),
    init: init!,
    body:
      init?.body === undefined
        ? null
        : (JSON.parse(String(init.body)) as Record<string, unknown>),
    headers: init?.headers as Record<string, string>,
  };
}

beforeEach(() => {
  process.env.YOOKASSA_SHOP_ID = SHOP_ID;
  process.env.YOOKASSA_SECRET_KEY = SECRET_KEY;
  process.env.YOOKASSA_API_URL = API;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  delete process.env.YOOKASSA_SHOP_ID;
  delete process.env.YOOKASSA_SECRET_KEY;
  delete process.env.YOOKASSA_API_URL;
  vi.unstubAllGlobals();
});

describe("initial payment", () => {
  it("authenticates, converts the amount and asks to save the method", async () => {
    fetchMock.mockResolvedValue(json(paymentObject));

    const payment = await createInitialPayment({
      amountMinor: 49_000,
      currency: "RUB",
      description: "Про, 1 месяц",
      idempotencyKey: "checkout:payment-1",
      returnUrl: "https://app.test/billing/return?payment=payment-1",
      metadata: { paymentId: "payment-1" },
    });

    const request = lastRequest();

    expect(request.url).toBe(API + "/payments");
    expect(request.init.method).toBe("POST");
    expect(request.headers.Authorization).toBe(
      "Basic " + Buffer.from(SHOP_ID + ":" + SECRET_KEY).toString("base64"),
    );
    expect(request.headers["Idempotence-Key"]).toBe("checkout:payment-1");
    expect(request.body).toMatchObject({
      amount: { value: "490.00", currency: "RUB" },
      capture: true,
      save_payment_method: true,
      confirmation: {
        type: "redirect",
        return_url: "https://app.test/billing/return?payment=payment-1",
      },
      metadata: { paymentId: "payment-1" },
    });
    expect(payment).toMatchObject({
      id: "provider-payment-1",
      status: "pending",
      confirmationUrl: "https://pay.test/1",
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
    });
  });
});

describe("renewal payment", () => {
  it("presents the stored method and sends no confirmation object", async () => {
    fetchMock.mockResolvedValue(
      json({ ...paymentObject, status: "succeeded", paid: true }),
    );

    await createRenewalPayment({
      amountMinor: 49_000,
      currency: "RUB",
      description: "Продление Про",
      idempotencyKey: "renewal:sub-1:1",
      paymentMethodId: "method-1",
    });

    const request = lastRequest();

    expect(request.body).toMatchObject({
      amount: { value: "490.00", currency: "RUB" },
      capture: true,
      payment_method_id: "method-1",
    });
    expect(request.body).not.toHaveProperty("confirmation");
    expect(request.headers["Idempotence-Key"]).toBe("renewal:sub-1:1");
  });
});

describe("failure classification", () => {
  it("maps a timeout to a retryable timeout", async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new Error("The operation was aborted"), {
        name: "TimeoutError",
      }),
    );

    const error = await createInitialPayment({
      amountMinor: 49_000,
      currency: "RUB",
      description: "Pro",
      idempotencyKey: "k",
      returnUrl: "https://app.test/return",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GatewayError);
    expect(error).toMatchObject({ kind: "timeout", retryable: true });
  });

  it("maps a refused connection to a retryable network error", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const error = await getPayment("provider-payment-1").catch(
      (caught: unknown) => caught,
    );

    expect(error).toMatchObject({ kind: "network", retryable: true });
  });

  it("maps a 4xx rejection to a non-retryable error with the provider code", async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          type: "error",
          code: "invalid_request",
          description: "Invalid amount",
        },
        400,
      ),
    );

    const error = await createInitialPayment({
      amountMinor: 49_000,
      currency: "RUB",
      description: "Pro",
      idempotencyKey: "k",
      returnUrl: "https://app.test/return",
    }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      kind: "rejected",
      retryable: false,
      code: "invalid_request",
      description: "Invalid amount",
      status: 400,
    });
  });

  it("maps a 5xx to a retryable server error", async () => {
    fetchMock.mockResolvedValue(json({ type: "error", code: "internal" }, 503));

    const error = await getPayment("provider-payment-1").catch(
      (caught: unknown) => caught,
    );

    expect(error).toMatchObject({
      kind: "server",
      retryable: true,
      status: 503,
    });
  });

  it("refuses an unreadable success body instead of guessing", async () => {
    fetchMock.mockResolvedValue(new Response("not json", { status: 200 }));

    const error = await getPayment("provider-payment-1").catch(
      (caught: unknown) => caught,
    );

    expect(error).toMatchObject({ kind: "server", code: "invalid_response" });
  });

  it("refuses to call out without credentials", async () => {
    delete process.env.YOOKASSA_SHOP_ID;

    const error = await getPayment("provider-payment-1").catch(
      (caught: unknown) => caught,
    );

    expect(error).toMatchObject({ kind: "rejected", code: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("payment parsing", () => {
  it("exposes the method status and a completed authorization attempt", async () => {
    fetchMock.mockResolvedValue(
      json({
        ...paymentObject,
        status: "pending",
        paid: false,
        payment_method: {
          ...paymentObject.payment_method,
          saved: false,
          status: "inactive",
        },
        authorization_details: {
          three_d_secure: {
            applied: false,
            method_completed: false,
            challenge_completed: false,
          },
        },
      }),
    );

    const payment = await getPayment("provider-payment-1");

    expect(payment.paymentMethod?.status).toBe("inactive");
    expect(payment.authorizationAttempted).toBe(true);
    expect(payment.threeDSecureChallengePending).toBe(false);
    expect(isAbandonedCheckoutPayment(payment)).toBe(true);
  });

  it("does not call an unfinished 3-D Secure challenge abandoned", async () => {
    fetchMock.mockResolvedValue(
      json({
        ...paymentObject,
        status: "pending",
        paid: false,
        payment_method: {
          ...paymentObject.payment_method,
          saved: false,
          status: "inactive",
        },
        authorization_details: {
          three_d_secure: {
            applied: true,
            challenge_completed: false,
          },
        },
      }),
    );

    const payment = await getPayment("provider-payment-1");

    expect(payment.authorizationAttempted).toBe(true);
    expect(payment.threeDSecureChallengePending).toBe(true);
    expect(isAbandonedCheckoutPayment(payment)).toBe(false);
  });

  it("treats a payment waiting at the card page as still open", async () => {
    fetchMock.mockResolvedValue(
      json({
        ...paymentObject,
        status: "pending",
        paid: false,
        payment_method: undefined,
      }),
    );

    const payment = await getPayment("provider-payment-1");

    expect(payment.paymentMethod).toBeNull();
    expect(payment.authorizationAttempted).toBe(false);
    expect(isAbandonedCheckoutPayment(payment)).toBe(false);
  });
});

describe("payment and refund lookups", () => {
  it("fetches a payment by the provider identifier with no idempotency key", async () => {
    fetchMock.mockResolvedValue(json(paymentObject));

    await getPayment("provider-payment-1");

    const request = lastRequest();
    expect(request.url).toBe(API + "/payments/provider-payment-1");
    expect(request.init.method).toBe("GET");
    expect(request.headers["Idempotence-Key"]).toBeUndefined();
  });

  it("creates a refund with the provider payment id and key", async () => {
    fetchMock.mockResolvedValue(
      json({
        id: "refund-1",
        status: "pending",
        amount: { value: "123.00", currency: "RUB" },
      }),
    );

    await createRefund({
      providerPaymentId: "provider-payment-1",
      amountMinor: 12_300,
      currency: "RUB",
      idempotencyKey: "refund:payment-1",
    });

    const request = lastRequest();
    expect(request.url).toBe(API + "/refunds");
    expect(request.headers["Idempotence-Key"]).toBe("refund:payment-1");
    expect(request.body).toMatchObject({
      payment_id: "provider-payment-1",
      amount: { value: "123.00", currency: "RUB" },
    });
  });
});
