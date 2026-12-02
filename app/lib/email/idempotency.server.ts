import { createHash } from "node:crypto";

/** Nightmail: 1-200 printable ASCII characters. */
const PRINTABLE_ASCII = /^[\x20-\x7e]{1,200}$/;

export function isValidIdempotencyKey(value: string): boolean {
  return PRINTABLE_ASCII.test(value);
}

/**
 * Build a Nightmail idempotency key from an unbounded value.
 *
 * Verification tokens are JWTs (several hundred characters), so "verify:" plus
 * the token exceeds the 200-character cap. Hashing keeps the key fixed-length
 * while preserving what matters: the same token produces the same key, so a
 * retry still dedupes, and a new token produces a new key, so a resend sends.
 */
export function idempotencyKey(prefix: string, value: string): string {
  const digest = createHash("sha256").update(value).digest("hex");
  return prefix + "-" + digest;
}
