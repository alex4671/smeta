/**
 * The paywall figures an action attaches to a refused creation. A route reads
 * them from `actionData`; the editor and the creation page share the shape so
 * one refusal reads the same in both places.
 */
export type EstimatePaywallView = { limit: number; used: number };

export function estimatePaywallFrom(
  actionData: unknown,
): EstimatePaywallView | null {
  if (typeof actionData !== "object" || actionData === null) return null;

  const record = actionData as Record<string, unknown>;
  const limit = record.paywallLimit;
  const used = record.paywallUsed;

  return typeof limit === "number" && typeof used === "number"
    ? { limit, used }
    : null;
}
