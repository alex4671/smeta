/**
 * The one read of the deployment's verification switch.
 *
 * Better Auth and the session guard both need the answer, and they must not
 * disagree: if the guard thought verification was optional while Better Auth
 * refused sign-in (or the reverse), a session would be either gated twice or
 * not at all. This module is the single source.
 *
 * Local development and the test suite ignore the flag: they have no mail
 * delivery, so gating sign-in on a link nobody can open would lock every
 * account out.
 */
const isProduction = process.env.NODE_ENV === "production";

export const emailVerificationRequired =
  isProduction && process.env.AUTH_REQUIRE_EMAIL_VERIFICATION === "true";
