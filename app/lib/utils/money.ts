/**
 * Money helpers shared by the billing catalogue and the estimate domain.
 *
 * Amounts are integers in minor units (kopeck for RUB) everywhere. The
 * provider's decimal string is produced only by `formatAmountMinor`, and
 * display formatting (`formatRub`) is deterministic so a test and a page
 * agree byte for byte.
 */

/**
 * The provider's decimal string for an integer amount: 49000 -> "490.00".
 * The sign is preserved for refund arithmetic, though prices are positive.
 */
export function formatAmountMinor(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error("Amount must be an integer number of minor units.");
  }

  const sign = amountMinor < 0 ? "-" : "";
  const absolute = Math.abs(amountMinor);
  const major = Math.floor(absolute / 100);
  const minor = absolute % 100;

  return `${sign}${major}.${minor.toString().padStart(2, "0")}`;
}

/**
 * Parse a provider decimal string into minor units without going through a
 * float. Returns null for anything that is not a plain decimal with at most
 * two fractional digits.
 */
export function parseAmountMinor(value: unknown): number | null {
  if (typeof value !== "string") return null;

  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;

  const [, sign, major, fraction = ""] = match;
  const amount = Number(major) * 100 + Number(fraction.padEnd(2, "0"));

  if (!Number.isSafeInteger(amount)) return null;

  return sign === "-" ? -amount : amount;
}

/**
 * Deterministic ruble display, no locale data: 99000 -> "990 ₽",
 * 99050 -> "990,50 ₽", 990000 -> "9 900 ₽". Thousands are grouped with a
 * plain space so the value is stable across ICU versions and test runners.
 */
export function formatRub(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error("Amount must be an integer number of minor units.");
  }

  const sign = amountMinor < 0 ? "−" : "";
  const absolute = Math.abs(amountMinor);
  const major = Math.floor(absolute / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const minor = absolute % 100;

  return minor === 0
    ? `${sign}${major} ₽`
    : `${sign}${major},${minor.toString().padStart(2, "0")} ₽`;
}
