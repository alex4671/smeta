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

/**
 * Parse a ruble amount typed into a money field. The Russian comma and the
 * dot are both accepted, as are spaces inside the number ("1 200,50"), and a
 * third fractional digit is rejected rather than silently rounded.
 */
export function parseRubMinor(value: unknown): number | null {
  if (typeof value !== "string") return null;

  const compact = value.replace(/\s/g, "");
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(compact);
  if (!match) return null;

  const [, major, fraction = ""] = match;
  const amount = Number(major) * 100 + Number(fraction.padEnd(2, "0"));

  return Number.isSafeInteger(amount) ? amount : null;
}

/**
 * The value a money text input starts with: "490,50", or "490" when there are
 * no kopeck. Deliberately ungrouped, because the parser above is the one the
 * field will read back.
 */
export function formatRublesInput(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error("Amount must be an integer number of minor units.");
  }

  const sign = amountMinor < 0 ? "-" : "";
  const absolute = Math.abs(amountMinor);
  const major = Math.floor(absolute / 100);
  const minor = absolute % 100;

  return minor === 0
    ? `${sign}${major}`
    : `${sign}${major},${minor.toString().padStart(2, "0")}`;
}
