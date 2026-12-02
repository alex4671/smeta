import { clientIp } from "../auth/rate-limit.server";
import { recordConsent } from "../billing/consent.server";

/**
 * A signup accepts the personal-data document before any subscription exists,
 * so the record has no subscription, amount or period. It is still the same
 * append-only consent journal the checkout uses.
 */
export async function recordSignupConsent(userId: string, request: Request) {
  return recordConsent({
    userId,
    subscriptionId: null,
    kind: "personal-data",
    amountMinor: null,
    currency: null,
    period: null,
    ipAddress: clientIp(request),
    userAgent: request.headers.get("user-agent"),
  });
}
