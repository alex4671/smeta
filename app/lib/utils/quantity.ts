/**
 * Quantity helpers for estimate lines.
 *
 * A quantity is stored as an integer number of thousandths, exactly like money
 * is stored in kopeck. The parser accepts the Russian comma and the dot, both
 * of which people type on a phone, and never goes through a float.
 */
const QUANTITY_SCALE = 1000;

/**
 * Parse a user-entered quantity into thousandths. Accepts a whole number or a
 * decimal with at most three fractional digits: "12,5" and "12.5" both become
 * 12500. Returns null for anything else, including text, negatives and a
 * fourth fractional digit.
 */
export function parseQuantityMilli(value: unknown): number | null {
  if (typeof value !== "string") return null;

  const match = /^(\d+)(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!match) return null;

  const [, whole, fraction = ""] = match;
  const quantity =
    Number(whole) * QUANTITY_SCALE + Number(fraction.padEnd(3, "0"));

  return Number.isSafeInteger(quantity) ? quantity : null;
}

/**
 * The value a quantity text input starts with: 12500 → "12,5", 12000 → "12".
 * The parser above reads it back to the same integer.
 */
export function formatQuantityMilli(quantityMilli: number): string {
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli < 0) {
    throw new Error("Quantity must be a non-negative safe integer.");
  }

  const whole = Math.floor(quantityMilli / QUANTITY_SCALE);
  const fraction = (quantityMilli % QUANTITY_SCALE)
    .toString()
    .padStart(3, "0")
    .replace(/0+$/, "");

  return fraction.length > 0 ? `${whole},${fraction}` : String(whole);
}
