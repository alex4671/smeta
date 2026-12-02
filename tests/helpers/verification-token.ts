import { createHmac } from "node:crypto";

/**
 * Mint the JWT Better Auth normally emails. The suite cannot read an inbox, so
 * the e2e tests reproduce the same signed token the mail would carry; Better
 * Auth verifies the HS256 signature and expiry when it is redeemed.
 *
 * The secret follows auth.server: BETTER_AUTH_SECRET when set, Better Auth's
 * documented default otherwise. The test runner and the server inherit the
 * same environment from Playwright.
 */
const DEFAULT_SECRET = "better-auth-secret-12345678901234567890";

export type VerificationClaims = {
  email: string;
  userId?: string;
  updateTo?: string;
  requestType?: string;
};

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function signVerificationToken(
  claims: VerificationClaims,
  { expiresIn = 60 * 60, now = Math.floor(Date.now() / 1000) } = {},
): string {
  const data = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({ ...claims, iat: now, exp: now + expiresIn }),
  ].join(".");
  const secret = process.env.BETTER_AUTH_SECRET || DEFAULT_SECRET;
  const signature = createHmac("sha256", secret)
    .update(data)
    .digest("base64url");

  return `${data}.${signature}`;
}
