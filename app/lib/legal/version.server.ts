import { legalVersionFromEnv } from "./version";

/**
 * The version a page shows and the consent journal records. Both read this one
 * function, so a display and its evidence cannot disagree.
 */
export function currentLegalVersion(): string {
  return legalVersionFromEnv(process.env.BILLING_TERMS_VERSION);
}
