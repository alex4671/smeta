import { sql } from "drizzle-orm";

import { estimate, estimateItem } from "../db/estimates-schema";

/**
 * The one SQL formula for an estimate total, shared by the list, the client
 * and object cards. It mirrors computeEstimateDocument: a line is thousandths
 * times kopeck rounded half up once, the document adjustment applies once to
 * the subtotal, and the result is clamped at zero. Totals are never stored.
 */

// Works always count. A material or free line counts only when it is common
// (no group) or belongs to the estimate's active variant, matching
// lineAppliesToVariant in the pure module. A hidden line never reaches the
// customer total, exactly as the editor and public PDF exclude it.
const lineApplies = sql`(${estimateItem.clientVisible} = 1
  and (${estimateItem.kind} not in ('material', 'free')
    or ${estimateItem.variantGroup} is null
    or ${estimateItem.variantGroup} not in ('standard', 'comfort', 'premium')
    or ${estimateItem.variantGroup} = ${estimate.activeVariant}))`;
const lineTotalSum = sql`sum(case when ${lineApplies}
  then (${estimateItem.quantityMilli} * ${estimateItem.unitPriceMinor} + 500) / 1000
  else 0 end)`;
const subtotal = sql`coalesce(${lineTotalSum}, 0)`;

export const estimateTotalSql = sql`case
  when ${estimate.adjustmentKind} = 'discount'
    then max(0, ${subtotal} - ((${subtotal} * ${estimate.adjustmentBasisPoints} + 5000) / 10000))
  when ${estimate.adjustmentKind} = 'markup'
    then ${subtotal} + ((${subtotal} * ${estimate.adjustmentBasisPoints} + 5000) / 10000)
  else ${subtotal}
end`;
