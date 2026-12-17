/**
 * Structured auth audit trail. A log line is deliberately boring: no
 * passwords, tokens or cookies, just the event, the address and enough
 * context for an operator to reconstruct a sequence.
 */
export type AuthAuditEvent =
  | "sign-in.succeeded"
  | "sign-in.failed"
  | "sign-in.rate-limited"
  | "sign-in.oauth-started"
  | "sign-in.oauth-failed"
  | "sign-in.oauth-rate-limited"
  | "sign-up.succeeded"
  | "sign-up.failed"
  | "sign-up.rate-limited"
  | "sign-up.consent-failed"
  | "sign-up.referral-failed"
  | "password-reset.requested"
  | "password-reset.rate-limited"
  | "password-reset.succeeded"
  | "password-reset.failed"
  | "email.verified"
  | "email.verification-failed"
  | "email.verification-resent"
  | "email.verification-resend-rate-limited"
  | "account.profile-updated"
  | "account.avatar-updated"
  | "account.avatar-deleted"
  | "account.team-left"
  | "account.email-change-requested"
  | "account.password-changed"
  | "account.password-set"
  | "account.notifications-updated"
  | "account.telegram-link-code"
  | "account.telegram-unlinked"
  | "account.session-revoked"
  | "account.other-sessions-revoked"
  | "account.deleted"
  | "audit.created"
  | "audit.signup-completed"
  | "audit.full-opened";

export function audit(
  event: AuthAuditEvent,
  details: Record<string, unknown> = {},
) {
  console.info(
    JSON.stringify({
      scope: "auth",
      event,
      at: new Date().toISOString(),
      ...details,
    }),
  );
}
