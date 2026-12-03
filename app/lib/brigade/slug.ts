/**
 * The public page address. A slug is a latin, lower-case, hyphen-separated
 * word that never moves once the owner has shared it, so the rules live in one
 * pure module: the settings form, the server and the tests read the same
 * check. Uniqueness is a database constraint; this module owns the shape and
 * the words that may never be taken because a route or the platform needs
 * them.
 */

export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 40;

/**
 * Route roots, platform files and words that would be confusing as a public
 * address. Reserved in any case so "API" cannot become "/b/api". Ticket 40
 * (custom domains) will reuse the same list before a subdomain is accepted.
 */
export const RESERVED_SLUGS: readonly string[] = [
  "account",
  "admin",
  "api",
  "app",
  "assets",
  "auth",
  "b",
  "billing",
  "brigade",
  "clients",
  "consents",
  "dashboard",
  "demo",
  "docs",
  "email",
  "estimates",
  "favicon",
  "files",
  "forgot-password",
  "health",
  "help",
  "index",
  "legal",
  "login",
  "logout",
  "mail",
  "manifest",
  "objects",
  "offer",
  "photos",
  "price-list",
  "privacy",
  "pro",
  "profile",
  "refunds",
  "reset-password",
  "robots",
  "root",
  "s",
  "signup",
  "sitemap",
  "static",
  "status",
  "support",
  "terms",
  "uploads",
  "verify-email",
  "www",
];

const RESERVED = new Set(RESERVED_SLUGS);
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const TRANSLITERATION: Record<string, string> = {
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
};

export type SlugValidation =
  | { ok: true; slug: string }
  | { ok: false; error: string };

/** Trim and fold case; the stored slug is always lower case. */
export function normalizeSlugInput(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isReservedSlug(value: unknown): boolean {
  return RESERVED.has(normalizeSlugInput(value));
}

/**
 * The one slug rule. An invalid address is refused with a sentence the owner
 * can act on, never silently rewritten.
 */
export function validateSlug(value: unknown): SlugValidation {
  const slug = normalizeSlugInput(value);

  if (slug.length === 0) {
    return { ok: false, error: "Укажите адрес страницы." };
  }

  if (slug.length < SLUG_MIN_LENGTH) {
    return {
      ok: false,
      error: "Адрес короче " + SLUG_MIN_LENGTH + " символов.",
    };
  }

  if (slug.length > SLUG_MAX_LENGTH) {
    return {
      ok: false,
      error: "Адрес длиннее " + SLUG_MAX_LENGTH + " символов.",
    };
  }

  if (!SLUG_PATTERN.test(slug)) {
    return {
      ok: false,
      error:
        "В адресе только латинские буквы, цифры и одиночные дефисы между ними.",
    };
  }

  if (isReservedSlug(slug)) {
    return { ok: false, error: "Этот адрес занят. Выберите другой." };
  }

  return { ok: true, slug };
}

function transliterate(value: string): string {
  let result = "";

  for (const character of value.toLowerCase()) {
    result += TRANSLITERATION[character] ?? character;
  }

  return result;
}

/**
 * A first suggestion for the settings form: transliterate the crew name,
 * replace every run of non-latin characters with one hyphen and keep the
 * result inside the length limit. The owner may always type another slug.
 */
export function slugifyName(name: string): string {
  const base = transliterate(name)
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-|-$/gu, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-$/u, "");
  const padded = base.length === 0 ? "brigada" : base;
  const longEnough =
    padded.length < SLUG_MIN_LENGTH ? "brigada-" + padded : padded;
  const reservedFree = isReservedSlug(longEnough)
    ? longEnough + "-brigada"
    : longEnough;

  return reservedFree.slice(0, SLUG_MAX_LENGTH).replace(/-$/u, "");
}
