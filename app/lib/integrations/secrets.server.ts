import { createHash, createHmac, randomBytes } from "node:crypto";

import { API_KEY_PREFIX } from "./api-key";
import { webhookSignedContent } from "./webhook";

/**
 * The only place an integration secret is generated, hashed or signed.
 *
 * API keys and webhook secrets are independent credentials: a leak of one
 * must not help with the other. Both are high-entropy random values, so a
 * plain SHA-256 is enough for the key lookup — there is no low-entropy
 * password to slow down. A signing secret must remain readable server-side,
 * so it is stored; an API key never is.
 */

const KEY_BYTES = 32;
const WEBHOOK_SECRET_BYTES = 32;

export function generateApiKey(): string {
  return API_KEY_PREFIX + randomBytes(KEY_BYTES).toString("base64url");
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export function generateWebhookSecret(): string {
  return "whsec_" + randomBytes(WEBHOOK_SECRET_BYTES).toString("base64url");
}

/**
 * The HMAC a receiver checks: SHA-256 over `<unix>.<raw body>` with the
 * endpoint secret. Hex is lower-case so the documented receiver snippet and
 * the header agree.
 */
export function signWebhookBody(
  secret: string,
  timestampSeconds: number,
  body: string,
): string {
  return createHmac("sha256", secret)
    .update(webhookSignedContent(timestampSeconds, body), "utf8")
    .digest("hex");
}

/** A receiver-side helper, also used by tests to prove the header is valid. */
export function verifyWebhookSignature(
  secret: string,
  timestampSeconds: number,
  body: string,
  signatureHex: string,
): boolean {
  const expected = signWebhookBody(secret, timestampSeconds, body);

  return expected.length === signatureHex.length && expected === signatureHex;
}
