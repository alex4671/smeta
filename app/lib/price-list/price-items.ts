/**
 * Pure price-list rules: the deduplication key and the search predicate.
 *
 * The catalogue is a dictionary of things the contractor sells, so the same
 * position must not appear twice because of a stray space or a capital letter.
 * Normalization lives here rather than in the database so the route, an import
 * (ticket 05) and a test all derive the same key.
 */

export const PRICE_ITEM_KINDS = ["work", "material"] as const;

export type PriceItemKind = (typeof PRICE_ITEM_KINDS)[number];

export const PRICE_ITEM_KIND_LABELS: Record<PriceItemKind, string> = {
  work: "Работа",
  material: "Материал",
};

export function isPriceItemKind(value: unknown): value is PriceItemKind {
  return value === "work" || value === "material";
}

export function priceItemKindLabel(kind: PriceItemKind): string {
  return PRICE_ITEM_KIND_LABELS[kind];
}

/** Collapse any run of whitespace into one space and lowercase the result. */
function collapse(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
}

/**
 * The unique key of a position inside one owner's catalogue: the kind and the
 * unit stay as typed, only the name is normalized.
 */
export function normalizePriceItemName(name: string): string {
  return collapse(name);
}

/** A category is free text: whitespace is noise, but the case is the label. */
export function normalizePriceItemCategory(
  category: string | null | undefined,
): string {
  return (category ?? "").trim().replace(/\s+/g, " ");
}

/**
 * Whether a position matches the free-text search. The query is matched
 * against both the name and the category, so «плитка» finds a material whose
 * category it is even when the name says «керамогранит».
 */
export function matchesPriceItemSearch(
  item: { name: string; category: string },
  query: string,
): boolean {
  const needle = collapse(query);

  if (needle.length === 0) return true;

  return (
    collapse(item.name).includes(needle) ||
    collapse(item.category).includes(needle)
  );
}
