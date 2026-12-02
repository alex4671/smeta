/**
 * Calendar dates as the interface prints them: 15.01.2026. Manual parts keep
 * the output independent of ICU data and of the server's timezone.
 */
export function formatRuDate(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) return String(value);

  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");

  return `${day}.${month}.${date.getUTCFullYear()}`;
}
