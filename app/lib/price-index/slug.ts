/**
 * URL slugs for the public price index. A category is free text typed by the
 * contractor, so the public path needs a deterministic Latin form: the same
 * category must always produce the same address, and a category with no
 * transliterable letters must still get a stable one.
 */

const CYRILLIC: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
  і: "i",
  ї: "yi",
  є: "ye",
  ґ: "g",
};

const FALLBACK = "kategoriya";

/**
 * Transliterate a Russian label into a lowercase ASCII slug. Runs of anything
 * that is not a letter or a digit become one dash; a label with no letters or
 * digits (or only punctuation) becomes the fixed fallback, never an empty path
 * segment.
 */
export function categorySlug(label: string): string {
  const transliterated = label
    .toLocaleLowerCase("ru-RU")
    .split("")
    .map((character) => CYRILLIC[character] ?? character)
    .join("");

  const slug = transliterated
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug.length > 0 ? slug : FALLBACK;
}
