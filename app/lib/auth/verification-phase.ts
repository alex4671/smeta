/**
 * Email verification as a phase, not a lattice of flags.
 *
 * Two machines live here:
 *
 * - The account's verification phase, derived from the stored user and the
 *   deployment switch. It feeds the dashboard reminder, the account badge and
 *   the resend action's "already verified" answer. `verification_required` is
 *   still a label: the guards let the session through (see session-phase.ts).
 * - The link's phase, derived from the token claims and Better Auth's answer.
 *   Claims choose the copy and the follow-up mail only; they never authorise
 *   anything, so a readable change claim with a rejected redemption is still
 *   `invalid`.
 */

/** The claims an email-verification token carries. Matched by the token reader. */
export type EmailVerificationClaims =
  | { kind: "signup"; userId: string | null; email: string }
  | {
      kind: "change-email";
      userId: string;
      /** The address on the account before the change. */
      previousEmail: string;
      /** The address the visitor is confirming. */
      newEmail: string;
    };

export type AccountVerificationPhase =
  | "verified"
  | "unverified_optional"
  | "unverified_required";

export type VerificationLinkPhase =
  | { phase: "invalid"; reason: "missing-token" | "rejected" }
  | {
      phase: "verified";
      via: "signup" | "change-email";
      email: string | null;
    }
  | {
      phase: "change_email_pending";
      userId: string;
      previousEmail: string;
      newEmail: string;
    };

/**
 * The account's verification phase. A missing user cannot have confirmed an
 * address, so it is unverified in whichever mode the deployment runs.
 */
export function accountVerificationPhase(
  user: { emailVerified: boolean } | null,
  options: { verificationRequired: boolean },
): AccountVerificationPhase {
  if (user?.emailVerified) return "verified";

  return options.verificationRequired
    ? "unverified_required"
    : "unverified_optional";
}

/**
 * What the /verify-email route should render.
 *
 * `verify` is Better Auth's answer: `ok` only after it accepted the
 * signature and expiry. A missing token lands here as `rejected`, and a
 * refused redemption is always invalid, even when the claims are readable.
 */
export function verificationLinkPhase(input: {
  token: string | null;
  claims: EmailVerificationClaims | null;
  verify: "ok" | "rejected";
}): VerificationLinkPhase {
  if (!input.token) return { phase: "invalid", reason: "missing-token" };

  if (input.verify === "rejected") {
    return { phase: "invalid", reason: "rejected" };
  }

  if (input.claims?.kind === "change-email") {
    return {
      phase: "verified",
      via: "change-email",
      email: input.claims.newEmail,
    };
  }

  return {
    phase: "verified",
    via: "signup",
    email: input.claims?.email ?? null,
  };
}

/**
 * A readable change-of-address claim means a change is in flight, before the
 * second link is redeemed. It is observability only: the route does not render
 * this, and a claim never proves the address.
 */
export function pendingEmailChangePhase(
  claims: EmailVerificationClaims | null,
): Extract<VerificationLinkPhase, { phase: "change_email_pending" }> | null {
  if (claims?.kind !== "change-email") return null;

  return {
    phase: "change_email_pending",
    userId: claims.userId,
    previousEmail: claims.previousEmail,
    newEmail: claims.newEmail,
  };
}
