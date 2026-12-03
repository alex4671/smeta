/**
 * The only module that talks to the payment provider.
 *
 * It owns the wire format: Basic auth, the Idempotence-Key header, the 15s
 * timeout, the minor-unit to decimal conversion and the defensive parsing of
 * untrusted JSON. Everything else in billing sees `ProviderPayment` and
 * `ProviderRefund`, never an HTTP response. No SDK: four endpoint shapes are
 * a smaller surface than a dependency tree.
 */

import { billingConfig } from "./config.server";
import { formatAmountMinor } from "./plans.server";

export const GATEWAY_TIMEOUT_MS = 15_000;

export type GatewayErrorKind = "timeout" | "network" | "rejected" | "server";

export class GatewayError extends Error {
  readonly kind: GatewayErrorKind;
  readonly code: string | null;
  readonly description: string | null;
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(options: {
    kind: GatewayErrorKind;
    message: string;
    code?: string | null;
    description?: string | null;
    retryable?: boolean;
    status?: number | null;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = "GatewayError";
    this.kind = options.kind;
    this.code = options.code ?? null;
    this.description = options.description ?? null;
    this.retryable = options.retryable ?? false;
    this.status = options.status ?? null;
  }
}

export type GatewayReceipt = {
  customerEmail: string;
  description: string;
  amountMinor: number;
  currency: string;
  vatCode: number;
  paymentSubject: string;
  paymentMode: string;
};

export type CreatePaymentBaseInput = {
  amountMinor: number;
  currency: string;
  description: string;
  idempotencyKey: string;
  metadata?: Record<string, string>;
  receipt?: GatewayReceipt;
};

export type CreateInitialPaymentInput = CreatePaymentBaseInput & {
  /** Same-origin return URL the provider sends the browser back to. */
  returnUrl: string;
  /** Defaults to true: the initial payment is what stores the method. */
  savePaymentMethod?: boolean;
  /**
   * Preselect a method on the provider's page. A subscription stores a card,
   * while a customer's estimate payment may choose a card form or an SBP QR.
   */
  paymentMethodType?: "bank_card" | "sbp";
};

export type CreateRenewalPaymentInput = CreatePaymentBaseInput & {
  /** The stored, shop-scoped method identifier. */
  paymentMethodId: string;
};

export type CreateRefundInput = {
  /** The provider's payment id, not ours. */
  providerPaymentId: string;
  amountMinor: number;
  currency: string;
  idempotencyKey: string;
  description?: string;
  receipt?: GatewayReceipt;
};

export type ProviderCard = {
  last4: string | null;
  brand: string | null;
  expiryMonth: number | null;
  expiryYear: number | null;
};

export type ProviderPaymentMethod = {
  id: string | null;
  saved: boolean;
  /** active / inactive / pending, when the provider reports it. */
  status?: string | null;
  card: ProviderCard | null;
};

export type ProviderPayment = {
  id: string;
  /** pending / waiting_for_capture / succeeded / canceled. */
  status: string;
  paid: boolean;
  test: boolean;
  amount: { value: string; currency: string };
  confirmationUrl: string | null;
  paymentMethod: ProviderPaymentMethod | null;
  cancellation: { party: string | null; reason: string | null } | null;
  /**
   * Whether the provider recorded an authorization attempt. A declined card
   * stays `pending` at YooKassa, but its authorization_details are present;
   * a card still waiting behind a 3-D Secure challenge has none.
   */
  authorizationAttempted?: boolean;
  /** True while a 3-D Secure challenge has not completed yet. */
  threeDSecureChallengePending?: boolean;
  createdAt: string | null;
};

export type ProviderRefund = {
  id: string;
  status: string;
  amount: { value: string; currency: string };
  createdAt: string | null;
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);

  return null;
}

function invalidResponse(what: string): GatewayError {
  return new GatewayError({
    kind: "server",
    message: "The payment provider returned an unreadable " + what + ".",
    code: "invalid_response",
    retryable: true,
  });
}

function parseAuthorization(record: JsonRecord): {
  attempted: boolean;
  threeDSecureChallengePending: boolean;
} {
  const authorization = asRecord(record.authorization_details);

  if (!authorization) {
    return { attempted: false, threeDSecureChallengePending: false };
  }

  const threeDSecure = asRecord(authorization.three_d_secure);

  return {
    attempted: true,
    threeDSecureChallengePending:
      threeDSecure?.applied === true &&
      threeDSecure.challenge_completed !== true,
  };
}

function parsePayment(raw: unknown): ProviderPayment {
  const record = asRecord(raw);
  const id = asString(record?.id);

  if (!record || !id) throw invalidResponse("payment");

  const amount = asRecord(record.amount);
  const method = asRecord(record.payment_method);
  const card = asRecord(method?.card);
  const cancellation = asRecord(record.cancellation_details);
  const authorization = parseAuthorization(record);

  return {
    id,
    status: asString(record.status) ?? "pending",
    paid: record.paid === true,
    test: record.test === true,
    amount: {
      value: asString(amount?.value) ?? "0.00",
      currency: asString(amount?.currency) ?? "",
    },
    confirmationUrl: asString(asRecord(record.confirmation)?.confirmation_url),
    paymentMethod: method
      ? {
          id: asString(method.id),
          // The provider reports a saved method with an identifier; some
          // account-to-account methods report neither.
          saved: method.saved === true,
          status: asString(method.status),
          card: card
            ? {
                last4: asString(card.last4),
                brand: asString(card.card_type),
                expiryMonth: asInteger(card.expiry_month),
                expiryYear: asInteger(card.expiry_year),
              }
            : null,
        }
      : null,
    cancellation: cancellation
      ? {
          party: asString(cancellation.party),
          reason: asString(cancellation.reason),
        }
      : null,
    authorizationAttempted: authorization.attempted,
    threeDSecureChallengePending: authorization.threeDSecureChallengePending,
    createdAt: asString(record.created_at),
  };
}

/**
 * Whether a pending checkout payment can no longer complete on the provider's
 * page. YooKassa keeps a declined card attempt `pending` and such a payment
 * cannot be cancelled through the API (capture=true), but the hosted page is
 * already terminal. Reusing its confirmation URL strands the payer on a
 * failure page until the provider expires the order.
 *
 * A card waiting behind 3-D Secure is not abandoned: it has no completed
 * authorization yet, or its challenge is still in progress.
 */
export function isAbandonedCheckoutPayment(payment: ProviderPayment): boolean {
  if (payment.status === "canceled") return true;

  return (
    payment.status === "pending" &&
    payment.authorizationAttempted === true &&
    payment.threeDSecureChallengePending !== true &&
    payment.paymentMethod?.status === "inactive"
  );
}

function parseRefund(raw: unknown): ProviderRefund {
  const record = asRecord(raw);
  const id = asString(record?.id);

  if (!record || !id) throw invalidResponse("refund");

  const amount = asRecord(record.amount);

  return {
    id,
    status: asString(record.status) ?? "pending",
    amount: {
      value: asString(amount?.value) ?? "0.00",
      currency: asString(amount?.currency) ?? "",
    },
    createdAt: asString(record.created_at),
  };
}

function receiptPayload(receipt: GatewayReceipt | undefined) {
  if (!receipt) return undefined;

  return {
    customer: { email: receipt.customerEmail },
    items: [
      {
        description: receipt.description,
        quantity: "1.00",
        amount: {
          value: formatAmountMinor(receipt.amountMinor),
          currency: receipt.currency,
        },
        vat_code: receipt.vatCode,
        payment_subject: receipt.paymentSubject,
        payment_mode: receipt.paymentMode,
      },
    ],
  };
}

function amountPayload(amountMinor: number, currency: string) {
  return { value: formatAmountMinor(amountMinor), currency };
}

type RequestOptions = {
  method: "GET" | "POST";
  path: string;
  body?: JsonRecord;
  idempotencyKey?: string;
};

/** Distinguishes "the body is not JSON" from a body that is literally `null`. */
const UNPARSABLE = Symbol("unparsable-body");

/** The provider always answers JSON; an empty body is a stored `null`. */
async function readResponseBody(response: Response): Promise<unknown> {
  const text = await response.text();

  if (text.length === 0) return null;

  try {
    return JSON.parse(text);
  } catch {
    return UNPARSABLE;
  }
}

async function request({
  method,
  path,
  body,
  idempotencyKey,
}: RequestOptions): Promise<unknown> {
  const config = billingConfig();

  if (!config.shopId || !config.secretKey) {
    throw new GatewayError({
      kind: "rejected",
      message:
        "Billing is not configured. Set YOOKASSA_SHOP_ID and YOOKASSA_SECRET_KEY.",
      code: "not_configured",
      retryable: false,
    });
  }

  const headers: Record<string, string> = {
    Authorization:
      "Basic " +
      Buffer.from(config.shopId + ":" + config.secretKey).toString("base64"),
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  if (method === "POST" && idempotencyKey) {
    headers["Idempotence-Key"] = idempotencyKey;
  }

  let response: Response;

  try {
    response = await fetch(config.apiUrl + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";

    if (name === "TimeoutError" || name === "AbortError") {
      throw new GatewayError({
        kind: "timeout",
        message: "The payment provider did not answer in time.",
        retryable: true,
        cause: error,
      });
    }

    throw new GatewayError({
      kind: "network",
      message: "The payment provider could not be reached.",
      retryable: true,
      cause: error,
    });
  }

  // `fetch` resolves on HTTP 4xx/5xx, so the status is checked before the body
  // is read: an error payload is parsed as the error it is, never as a result.
  if (!response.ok) {
    const error = asRecord(await readResponseBody(response));
    const kind =
      response.status === 429 || response.status >= 500 ? "server" : "rejected";

    throw new GatewayError({
      kind,
      message:
        asString(error?.description) ??
        "The payment provider rejected the request.",
      code: asString(error?.code),
      description: asString(error?.description),
      status: response.status,
      retryable: kind === "server",
    });
  }

  const parsed = await readResponseBody(response);

  // An empty success body is a stored `null`; anything unparsable is not a
  // success payload whatever the status says.
  if (parsed === UNPARSABLE) throw invalidResponse("response");

  return parsed;
}

/**
 * The initial payment: an amount from our catalogue, capture enabled, a
 * redirect confirmation with our same-origin return URL, and a request to
 * save the method. The provider's payment page is what the browser opens.
 */
export async function createInitialPayment(
  input: CreateInitialPaymentInput,
): Promise<ProviderPayment> {
  const body: JsonRecord = {
    amount: amountPayload(input.amountMinor, input.currency),
    capture: true,
    confirmation: { type: "redirect", return_url: input.returnUrl },
    save_payment_method: input.savePaymentMethod ?? true,
    description: input.description,
  };

  if (input.metadata) body.metadata = input.metadata;

  if (input.paymentMethodType) {
    body.payment_method_data = { type: input.paymentMethodType };
  }

  const receipt = receiptPayload(input.receipt);
  if (receipt) body.receipt = receipt;

  const raw = await request({
    method: "POST",
    path: "/payments",
    body,
    idempotencyKey: input.idempotencyKey,
  });

  return parsePayment(raw);
}

/**
 * A renewal: the frozen amount and the stored method identifier, with no
 * confirmation object. The provider rejects a confirmation on a charge that
 * has no payer in front of it.
 */
export async function createRenewalPayment(
  input: CreateRenewalPaymentInput,
): Promise<ProviderPayment> {
  const body: JsonRecord = {
    amount: amountPayload(input.amountMinor, input.currency),
    capture: true,
    payment_method_id: input.paymentMethodId,
    description: input.description,
  };

  if (input.metadata) body.metadata = input.metadata;

  const receipt = receiptPayload(input.receipt);
  if (receipt) body.receipt = receipt;

  const raw = await request({
    method: "POST",
    path: "/payments",
    body,
    idempotencyKey: input.idempotencyKey,
  });

  return parsePayment(raw);
}

/** Re-fetch a payment; the record it returns is authoritative, not a webhook body. */
export async function getPayment(
  providerPaymentId: string,
): Promise<ProviderPayment> {
  const raw = await request({
    method: "GET",
    path: "/payments/" + encodeURIComponent(providerPaymentId),
  });

  return parsePayment(raw);
}

export async function createRefund(
  input: CreateRefundInput,
): Promise<ProviderRefund> {
  const body: JsonRecord = {
    payment_id: input.providerPaymentId,
    amount: amountPayload(input.amountMinor, input.currency),
    description: input.description ?? "Возврат по подписке",
  };

  const receipt = receiptPayload(input.receipt);
  if (receipt) body.receipt = receipt;

  const raw = await request({
    method: "POST",
    path: "/refunds",
    body,
    idempotencyKey: input.idempotencyKey,
  });

  return parseRefund(raw);
}

export async function getRefund(
  providerRefundId: string,
): Promise<ProviderRefund> {
  const raw = await request({
    method: "GET",
    path: "/refunds/" + encodeURIComponent(providerRefundId),
  });

  return parseRefund(raw);
}
