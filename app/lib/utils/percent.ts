/**
 * Percent helpers for the one document-level discount or markup. A percent is
 * stored as integer basis points (1% = 100), just like money is stored as
 * integer kopeck, so 12.5% never becomes a float in the database.
 *
 * The parser accepts the comma and the dot and caps the value at the global
 * maximum a markup may use (1000%). The narrower discount cap is enforced by
 * the totals module, where the adjustment kind is known.
 */
const PERCENT_SCALE = 100;
const MAX_PERCENT_BASIS_POINTS = 100_000;

/** Parse "12,5" into 1250 basis points; null for anything out of range. */
export function parsePercentBp(value: unknown): number | null {
  if (typeof value !== "string") return null;

  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;

  const [, whole, fraction = ""] = match;
  const basisPoints =
    Number(whole) * PERCENT_SCALE + Number(fraction.padEnd(2, "0"));

  if (!Number.isSafeInteger(basisPoints)) return null;
  if (basisPoints > MAX_PERCENT_BASIS_POINTS) return null;

  return basisPoints;
}

/** The value a percent input starts with: 1250 → "12,5", 1000 → "10". */
export function formatPercentBp(basisPoints: number): string {
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0) {
    throw new Error("Percent must be a non-negative safe integer.");
  }

  const whole = Math.floor(basisPoints / PERCENT_SCALE);
  const fraction = (basisPoints % PERCENT_SCALE)
    .toString()
    .padStart(2, "0")
    .replace(/0+$/, "");

  return fraction.length > 0 ? `${whole},${fraction}` : String(whole);
}
