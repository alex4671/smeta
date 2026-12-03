import {
  createHash,
  createHmac,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

/**
 * Cryptographic primitives for the simple electronic signature.
 *
 * The contract snapshot is hashed exactly as it is stored, so the printed
 * fingerprint can be recomputed from the document. A one-time code is never
 * stored in clear text: only an HMAC under a server secret is kept, and a
 * constant-time comparison decides whether the code matches.
 *
 * The fixed development fallback mirrors the share-link secret. A production
 * deployment sets BETTER_AUTH_SECRET or a dedicated CONTRACT_CODE_SECRET.
 */

const DEV_SECRET = "smeta-contract-signature-development-only";
const CODE_CONTEXT = "smeta-contract-code:";

export const CONTRACT_CODE_TTL_MS = 10 * 60_000;
export const CONTRACT_CODE_MAX_ATTEMPTS = 5;

export function resolveContractCodeSecret(): string {
  return (
    process.env.CONTRACT_CODE_SECRET?.trim() ||
    process.env.SHARE_LINK_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    DEV_SECRET
  );
}

/** SHA-256 of the exact serialized snapshot: the document fingerprint. */
export function hashContractSnapshot(serialized: string): string {
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

export type ContractSignatureEvidence = {
  documentHash: string;
  method: string;
  name: string;
  phone: string;
  email: string | null;
  signedAt: string;
  ipAddress: string | null;
  userAgent: string | null;
};

/**
 * SHA-256 over the document hash and every evidence field, in a fixed order.
 * It proves that the stored evidence belongs to this document without adding a
 * second document hash.
 */
export function hashContractSignature(
  evidence: ContractSignatureEvidence,
): string {
  const payload = [
    "v1",
    evidence.documentHash,
    evidence.method,
    evidence.name,
    evidence.phone,
    evidence.email ?? "",
    evidence.signedAt,
    evidence.ipAddress ?? "",
    evidence.userAgent ?? "",
  ].join("\u0000");

  return createHash("sha256").update(payload, "utf8").digest("hex");
}

/** Six digits with leading zeroes kept; never derived from a guessable value. */
export function createContractCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function codeSignature(
  contractId: string,
  code: string,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(CODE_CONTEXT + contractId + ":" + code)
    .digest("hex");
}

export function hashContractCode(
  contractId: string,
  code: string,
  secret = resolveContractCodeSecret(),
): string {
  return codeSignature(contractId, code, secret);
}

export function contractCodeMatches(
  contractId: string,
  code: string,
  storedHash: string,
  secret = resolveContractCodeSecret(),
): boolean {
  const expected = Buffer.from(codeSignature(contractId, code, secret), "hex");
  const actual = Buffer.from(storedHash, "hex");

  if (expected.length !== actual.length) return false;

  return timingSafeEqual(expected, actual);
}
