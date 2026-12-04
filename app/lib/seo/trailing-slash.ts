/**
 * Trailing-slash redirects are a search-engine concern, not a route concern:
 * /ceny/ and /ceny are the same document, and a 301 keeps crawlers from
 * treating them as two. Only GET and HEAD are safe to normalise; form posts,
 * API calls, .well-known proofs and static files are left untouched.
 */

const REDIRECT_METHODS = new Set(["GET", "HEAD"]);
const STATIC_PREFIXES = [
  "/.well-known/",
  "/assets/",
  "/icons/",
  "/og/",
  "/static/",
];

export function trailingSlashRedirectUrl(request: Request): URL | null {
  if (!REDIRECT_METHODS.has(request.method.toUpperCase())) return null;

  let url: URL;

  try {
    url = new URL(request.url);
  } catch {
    return null;
  }

  const pathname = url.pathname;

  if (pathname === "/" || !pathname.endsWith("/")) return null;

  const withoutTrailingSlash = pathname.replace(/\/+$/, "");

  if (!withoutTrailingSlash) return null;

  if (
    STATIC_PREFIXES.some(
      (prefix) =>
        withoutTrailingSlash === prefix.slice(0, -1) ||
        withoutTrailingSlash.startsWith(prefix),
    )
  ) {
    return null;
  }

  const lastSegment = withoutTrailingSlash.slice(
    withoutTrailingSlash.lastIndexOf("/") + 1,
  );

  // A file-like path is static even when a crawler appends a slash.
  if (lastSegment.includes(".")) return null;

  url.pathname = withoutTrailingSlash;

  return url;
}
