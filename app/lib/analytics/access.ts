/**
 * Who may open the internal funnel dashboard.
 *
 * The product has no user-facing admin role, so access is a deployment
 * allowlist: a comma-separated list of operator addresses. An empty or
 * missing list denies everyone instead of silently exposing every account's
 * funnel to the first visitor. Addresses are compared case-insensitively
 * because the auth layer normalises them only for storage.
 */
export function parseAnalyticsOwnerEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0);
}

export function isAnalyticsOwner(
  email: string | null | undefined,
  allowlist: readonly string[],
): boolean {
  if (!email || allowlist.length === 0) return false;

  return allowlist.includes(email.trim().toLowerCase());
}
