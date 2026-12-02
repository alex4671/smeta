import type { Entitlements } from "../billing/entitlements";
import type { PdfAccess } from "./pdf-view";

/**
 * Map the capability map onto the two PDF decisions it owns: the service
 * attribution and the contractor logo. Routes pass this object to the pure
 * view builder, so neither the PDF nor the public page re-derives access from
 * a plan name.
 */
export function pdfAccessFromEntitlements(
  entitlements: Entitlements,
): PdfAccess {
  return {
    pro: entitlements.tier !== "free",
    watermark: !entitlements.features.pdfWithoutAttribution,
    contractorLogo: entitlements.features.contractorLogo,
  };
}
