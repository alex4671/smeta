/**
 * The canonical public origin of the site.
 *
 * A production deployment sets PUBLIC_ORIGIN (or BETTER_AUTH_URL) so canonical
 * links, robots.txt and the sitemap do not depend on the Host header, a proxy
 * rewrite or a www/apex spelling. An unset or malformed value falls back to
 * the request origin instead of failing the page.
 */

function configuredOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim();

  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);

    if (url.protocol !== "http:" && url.protocol !== "https:") return null;

    return url.origin;
  } catch {
    return null;
  }
}

export function publicOrigin(request: Request): string {
  const configured =
    configuredOrigin(process.env.PUBLIC_ORIGIN) ??
    configuredOrigin(process.env.BETTER_AUTH_URL);

  if (configured) return configured;

  try {
    return new URL(request.url).origin;
  } catch {
    return "";
  }
}

/**
 * An absolute canonical URL for the request path. Query parameters are never
 * part of a canonical: UTM tags and click ids are cleaned by robots.txt and
 * must not create a second address for the same document.
 */
export function canonicalUrl(request: Request, pathname?: string): string {
  const fallback = (() => {
    try {
      return new URL(request.url).pathname;
    } catch {
      return "/";
    }
  })();
  const raw = pathname ?? fallback;
  const pathOnly = raw.split(/[?#]/, 1)[0] ?? "/";
  const withLeadingSlash = pathOnly.startsWith("/") ? pathOnly : "/" + pathOnly;
  const withoutTrailingSlash = withLeadingSlash.replace(/\/+$/, "");

  return publicOrigin(request) + (withoutTrailingSlash || "/");
}
