/**
 * `@react-pdf` silently loses a character its font does not have: NotoSans in
 * assets/fonts has no U+2212, so a discount printed as a positive amount. The
 * view models keep the typographic minus for HTML and tests; this last step
 * before layout turns it into the ASCII hyphen the embedded font does have.
 */
export function pdfSafeText<T>(value: T): T {
  if (typeof value === "string") {
    return value.replaceAll("−", "-") as T;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => pdfSafeText(entry)) as T;
  }

  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([key, entry]) => [key, pdfSafeText(entry)],
    );

    return Object.fromEntries(entries) as T;
  }

  return value;
}
