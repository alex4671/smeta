import {
  formatAmountMinor,
  formatRub,
  getPlan,
  type Plan,
} from "../../app/lib/billing/plans.server";

/**
 * The catalogue is the one source of truth for a plan's price.
 *
 * Billing tests import these plans instead of repeating an amount, so a price
 * change only touches `billing-plans.test.ts` (which pins the catalogue on
 * purpose) and not every fixture that merely has to match it.
 */
export const proMonthly = getPlan("pro-monthly")!;
export const proAnnual = getPlan("pro-annual")!;
export const businessMonthly = getPlan("business-monthly")!;
export const businessAnnual = getPlan("business-annual")!;

/** The provider's decimal string for a plan's price, e.g. "990.00". */
export function providerAmount(plan: Plan): string {
  return formatAmountMinor(plan.amountMinor);
}

/** The page's price label for a plan, e.g. "990 ₽". */
export function formatPlanPrice(plan: Plan): string {
  return formatRub(plan.amountMinor);
}
