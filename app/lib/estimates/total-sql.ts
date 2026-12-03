import { sql } from "drizzle-orm";

import { estimate, estimateItem } from "../db/estimates-schema";

/**
 * The one SQL formula for an estimate total, shared by the list, the client
 * and object cards. It mirrors computeEstimateDocument: a line is thousandths
 * times kopeck rounded half up once, the document adjustment applies once to
 * the subtotal, and the result is clamped at zero. Totals are never stored.
 */

const lineTotalSum = sql`sum((${estimateItem.quantityMilli} * ${estimateItem.unitPriceMinor} + 500) / 1000)`;
const subtotal = sql`coalesce(${lineTotalSum}, 0)`;

export const estimateTotalSql = sql`case
  when ${estimate.adjustmentKind} = 'discount'
    then max(0, ${subtotal} - ((${subtotal} * ${estimate.adjustmentBasisPoints} + 5000) / 10000))
  when ${estimate.adjustmentKind} = 'markup'
    then ${subtotal} + ((${subtotal} * ${estimate.adjustmentBasisPoints} + 5000) / 10000)
  else ${subtotal}
end`;
