/**
 * The server events that make up the estimate funnel.
 *
 * The names are deliberately narrow: an event records that one step happened
 * to one estimate, not what the customer typed or how much they paid. The
 * trigger migration writes them, so every creation path (blank, template,
 * copy, AI, floor plan) is covered without each route remembering to call an
 * emitter.
 */
export const PRODUCT_EVENT_NAMES = [
  "estimate.created",
  "estimate.sent",
  "estimate.viewed",
  "estimate.approved",
  "estimate.payment_received",
  "estimate.act_issued",
] as const;

export type ProductEventName = (typeof PRODUCT_EVENT_NAMES)[number];

/** The event that proves a funnel stage, in stage order. */
export const FUNNEL_EVENTS = [
  "estimate.created",
  "estimate.sent",
  "estimate.viewed",
  "estimate.approved",
  "estimate.payment_received",
] as const;

export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

export function isProductEventName(value: unknown): value is ProductEventName {
  return (
    typeof value === "string" &&
    (PRODUCT_EVENT_NAMES as readonly string[]).includes(value)
  );
}
