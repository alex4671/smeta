/**
 * The customer's language. It is a property of the visit, not of the account:
 * the public page is read without registration, so the choice travels in a
 * `lang` query parameter and is remembered in a cookie. The owner's internal
 * pages stay Russian, and the customer's own words are never translated.
 *
 * Resolution is deliberately explicit and server-side: query parameter first,
 * then the cookie, then Russian. There is no Accept-Language guessing, so the
 * default document of a new visitor is one language, exactly as the ticket asks.
 */

export const LOCALES = ["ru", "en", "tr", "uz"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "ru";

/** One year; the customer can change it any time from the page. */
export const LOCALE_COOKIE = "smeta_locale";
export const LOCALE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

export const LOCALE_LABELS: Record<Locale, string> = {
  ru: "Русский",
  en: "English",
  tr: "Türkçe",
  uz: "Oʻzbekcha",
};

/** BCP 47 tags for the PDF document metadata and the page's lang attribute. */
export const LOCALE_TAGS: Record<Locale, string> = {
  ru: "ru-RU",
  en: "en-US",
  tr: "tr-TR",
  uz: "uz-Latn-UZ",
};

export function isLocale(value: unknown): value is Locale {
  return (
    typeof value === "string" && (LOCALES as readonly string[]).includes(value)
  );
}

/** An unknown or empty value is Russian, never a thrown error. */
export function readLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

export function localeFromCookie(request: Request): Locale | null {
  const value = readCookie(request);

  return isLocale(value) ? value : null;
}

function readCookie(request: Request): string | null {
  const header = request.headers.get("cookie");

  if (!header) return null;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");

    if (separator === -1) continue;

    if (part.slice(0, separator).trim() === LOCALE_COOKIE) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }

  return null;
}

/** `?lang=` wins over the stored cookie; no choice at all means Russian. */
export function resolveLocale(request: Request): Locale {
  const query = new URL(request.url).searchParams.get("lang");

  if (isLocale(query)) return query;

  return readLocale(readCookie(request));
}

/**
 * Persist the explicit query choice. A request without `?lang=` writes no
 * cookie, so merely opening somebody else's link does not overwrite a
 * preference the visitor made earlier somewhere else.
 */
export function localeCookieFromRequest(request: Request): string | null {
  const url = new URL(request.url);
  const query = url.searchParams.get("lang");

  if (!isLocale(query)) return null;

  return serializeLocaleCookie(query, url.protocol === "https:");
}

export function serializeLocaleCookie(locale: Locale, secure: boolean): string {
  return [
    LOCALE_COOKIE + "=" + encodeURIComponent(locale),
    "Path=/",
    "Max-Age=" + LOCALE_COOKIE_MAX_AGE,
    "SameSite=Lax",
    secure ? "Secure" : null,
  ]
    .filter((part): part is string => part !== null)
    .join("; ");
}

/**
 * The same address in another language. Every other query parameter survives,
 * so switching language never drops a revision or a payment result.
 */
export function localeHref(href: string, locale: Locale): string {
  const url = new URL(href, "http://local.invalid");

  url.searchParams.set("lang", locale);

  return url.pathname + (url.search ? url.search : "") + url.hash;
}

/** Append the language to a resource link (PDF, act file) only when needed. */
export function withLocaleQuery(href: string, locale: Locale): string {
  return locale === DEFAULT_LOCALE ? href : localeHref(href, locale);
}
