import { isAnalyticsOwner, parseAnalyticsOwnerEmails } from "./access";

/**
 * The analytics allowlist comes from the environment on each call, so a test
 * can pin it without restarting the module graph. Production sets
 * ANALYTICS_OWNER_EMAILS; an unset value denies access to the page.
 */
export function analyticsOwnerEmails(): string[] {
  return parseAnalyticsOwnerEmails(process.env.ANALYTICS_OWNER_EMAILS);
}

export function canViewInternalAnalytics(user: {
  email: string | null;
}): boolean {
  return isAnalyticsOwner(user.email, analyticsOwnerEmails());
}
