import { z } from "zod";

import type { EmailVerificationClaims } from "./verification-phase";

/**
 * What the app needs to know about an email link before it renders a page or
 * picks a message template.
 *
 * The claims are read, not trusted: Better Auth verifies the signature and
 * expiry when the token is redeemed, and this module only decides which copy
 * and which notice to use. A forged token therefore cannot change an account;
 * it can only fail verification.
 */
const claimsSchema = z.object({
  email: z.string(),
  userId: z.string().optional(),
  updateTo: z.string().optional(),
  requestType: z.string().optional(),
});

export type EmailVerificationRequest = EmailVerificationClaims;

export function readEmailVerificationToken(
  token: string,
): EmailVerificationRequest | null {
  const payload = token.split(".")[1];

  if (!payload) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    const parsed = claimsSchema.safeParse(decoded);

    if (!parsed.success) return null;

    const { email, userId, updateTo, requestType } = parsed.data;

    if (requestType === "change-email-verification" && updateTo && userId) {
      return {
        kind: "change-email",
        userId,
        previousEmail: email,
        newEmail: updateTo,
      };
    }

    return { kind: "signup", userId: userId ?? null, email };
  } catch {
    return null;
  }
}
