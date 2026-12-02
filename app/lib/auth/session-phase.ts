/**
 * The app boundary's view of a Better Auth session.
 *
 * Better Auth still owns freshness, expiry and revocation. This selector only
 * names what the request means for the guards: a visitor with no session, a
 * signed-in account, or a signed-in account whose address the deployment
 * requires confirming.
 *
 * `verification_required` is a label, not a gate. It is only reachable when
 * the deployment flag flips on for an existing session (sign-in is refused and
 * Yandex addresses arrive pre-verified), and the guards still let that
 * session through exactly like `signed_in`.
 */

export type SessionPhase<S extends { user: { emailVerified: boolean } }> =
  | { phase: "guest" }
  | { phase: "signed_in"; session: S }
  | { phase: "verification_required"; session: S };

export function sessionPhase<S extends { user: { emailVerified: boolean } }>(
  session: S | null,
  options: { verificationRequired: boolean },
): SessionPhase<S> {
  if (!session) return { phase: "guest" };

  if (session.user.emailVerified || !options.verificationRequired) {
    return { phase: "signed_in", session };
  }

  return { phase: "verification_required", session };
}
