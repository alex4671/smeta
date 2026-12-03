import {
  sendEmail as requestSendEmail,
  uploadAttachment as requestUploadAttachment,
} from "@nightmail/sdk";
import { createClient } from "@nightmail/sdk/client";
import type { SendEmailInput } from "@nightmail/sdk";

import { isValidIdempotencyKey } from "./idempotency.server";

/**
 * Nightmail email, server only: the API key must never reach the browser.
 *
 * The key lives in NIGHTMAIL_API_KEY (a gitignored `.env` locally, or the
 * host's secrets in production). Until the workspace verifies a domain of its
 * own, sends use its built-in domain and may only reach workspace members.
 */
const NIGHTMAIL_BASE_URL = "https://nightmail.dev";

function getApiKey(): string {
  const key = process.env.NIGHTMAIL_API_KEY;

  if (!key) {
    throw new Error(
      "NIGHTMAIL_API_KEY is not set. Add it to .env (see .env.example).",
    );
  }

  return key;
}

/** Shared client for other Nightmail calls (domains, inboxes, receiving). */
export const nightmail = createClient({
  baseUrl: NIGHTMAIL_BASE_URL,
  auth: (scheme) => (scheme.scheme === "bearer" ? getApiKey() : undefined),
});

export type { SendEmailInput };

/**
 * A delivery failure with a message that is safe to show a visitor.
 *
 * The SDK error carries Nightmail's response body (recipient, bounce code,
 * request id). That belongs in the operator log, not in an auth route's
 * server-action payload or the error page, so it travels as the cause.
 */
export class EmailDeliveryError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The email provider could not queue the message.", options);
    this.name = "EmailDeliveryError";
  }
}

/**
 * Queue an email. 202 means queued, not delivered; pass a stable
 * idempotencyKey when a retry must not send twice.
 */
export async function sendEmail(
  email: SendEmailInput,
  { idempotencyKey }: { idempotencyKey?: string } = {},
) {
  if (idempotencyKey && !isValidIdempotencyKey(idempotencyKey)) {
    // Fail here rather than at the API: the message names the local cause.
    throw new Error(
      "Idempotency-Key must be 1-200 printable ASCII characters. Use idempotencyKey() from email/idempotency.server.ts.",
    );
  }

  try {
    const { data } = await requestSendEmail({
      client: nightmail,
      body: email,
      headers: idempotencyKey
        ? { "Idempotency-Key": idempotencyKey }
        : undefined,
      throwOnError: true,
    });

    return data;
  } catch (error) {
    // Log the provider's answer for operators, then throw a message the auth
    // flows can hand to a visitor without leaking delivery internals.
    console.error("Nightmail send failed", error);
    throw new EmailDeliveryError({ cause: error });
  }
}

/**
 * Upload one file and return the provider id a send can reference. The PDF
 * approval copy is the first caller; the idempotency key makes a retried
 * upload return the same attachment instead of storing a second copy.
 */
export async function uploadEmailAttachment(input: {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
  idempotencyKey?: string;
}) {
  const { data } = await requestUploadAttachment({
    client: nightmail,
    body: {
      filename: input.filename,
      contentType: input.contentType,
      disposition: "attachment",
      content: Buffer.from(input.bytes).toString("base64"),
    },
    headers: input.idempotencyKey
      ? { "Idempotency-Key": input.idempotencyKey }
      : undefined,
    throwOnError: true,
  });

  return data;
}
