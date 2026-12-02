import type { EmailVerificationClaims } from "./verification-phase";

/**
 * The two-address state of an email change.
 *
 * `current` is the account loader's truth: Better Auth keeps the old address
 * in the user row, and the old address keeps signing in, until the second link
 * is redeemed. `change_requested` is the email intent's success outcome and
 * is not persisted (verification tokens are stateless). `confirmed` is the
 * /verify-email outcome for a change claim.
 */
export type EmailChangePhase =
  | { phase: "current" }
  | { phase: "change_requested"; newEmail: string }
  | { phase: "confirmed"; previousEmail: string; newEmail: string };

/** The account row still holds the address the visitor signed in with. */
export function currentEmailChangePhase(): EmailChangePhase {
  return { phase: "current" };
}

/** The email intent accepted a new address; the old one still signs in. */
export function requestedEmailChange(newEmail: string): EmailChangePhase {
  return { phase: "change_requested", newEmail };
}

/** The change claim was redeemed, so the new address is now the account's. */
export function confirmedEmailChange(
  claims: EmailVerificationClaims | null,
): EmailChangePhase | null {
  if (claims?.kind !== "change-email") return null;

  return {
    phase: "confirmed",
    previousEmail: claims.previousEmail,
    newEmail: claims.newEmail,
  };
}
