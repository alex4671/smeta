import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * The reconstructible public-link token.
 *
 * The old token was 32 random bytes with only its SHA-256 hash stored, so a
 * second PDF could never show the same address. A v2 token carries the link
 * row id and an HMAC over that id:
 *
 *     v2.<16-char link id>.<23-char signature>
 *
 * The id is the primary key of the share_link row, so the full token can be
 * regenerated on every download; revoking the row still closes the link. The
 * signature stops somebody from enumerating row ids without the secret.
 * Legacy hash-only tokens keep resolving through the stored hash.
 */

const VERSION = "v2";
const LINK_ID_BYTES = 12;
const SIGNATURE_BYTES = 17;
const SIGNED_TOKEN_PATTERN = /^v2\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{23})$/;
const LEGACY_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SIGNATURE_CONTEXT = "smeta-share-link:";
const DEV_SECRET = "smeta-share-link-development-only";

export type ParsedShareToken =
  | { kind: "signed"; linkId: string; signature: string }
  | { kind: "legacy"; token: string };

/**
 * The deployment secret. Better Auth already requires one in production; a
 * separate SHARE_LINK_SECRET allows rotating links independently. The fixed
 * development fallback keeps local tests deterministic and is never used in a
 * production deployment that sets BETTER_AUTH_SECRET.
 */
export function resolveShareSecret(): string {
  return (
    process.env.SHARE_LINK_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    DEV_SECRET
  );
}

export function createShareLinkId(): string {
  return randomBytes(LINK_ID_BYTES).toString("base64url");
}

function signatureFor(linkId: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(SIGNATURE_CONTEXT + linkId)
    .digest("base64url")
    .slice(0, Math.ceil((SIGNATURE_BYTES * 4) / 3));
}

export function signShareToken(
  linkId: string,
  secret = resolveShareSecret(),
): string {
  return `${VERSION}.${linkId}.${signatureFor(linkId, secret)}`;
}

function sameSignature(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");

  if (leftBytes.length !== rightBytes.length) return false;

  return timingSafeEqual(leftBytes, rightBytes);
}

export function verifyShareSignature(
  linkId: string,
  signature: string,
  secret = resolveShareSecret(),
): boolean {
  return sameSignature(signatureFor(linkId, secret), signature);
}

/** Classify a token from the URL; null means it cannot be one of ours. */
export function parseShareToken(token: unknown): ParsedShareToken | null {
  if (typeof token !== "string") return null;

  const signed = SIGNED_TOKEN_PATTERN.exec(token);

  if (signed) {
    return { kind: "signed", linkId: signed[1]!, signature: signed[2]! };
  }

  if (LEGACY_TOKEN_PATTERN.test(token)) {
    return { kind: "legacy", token };
  }

  return null;
}
