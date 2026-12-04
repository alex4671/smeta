/**
 * Sitemap helpers kept pure so the XML shape and escaping are testable without
 * a database or React Router.
 */

export type SitemapEntry = {
  loc: string;
  lastmod?: string;
};

const XML_ENTITIES: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  "'": "&apos;",
  '"': "&quot;",
};

export function xmlEscape(value: string): string {
  return value.replace(
    /[<>&'"]/g,
    (character) => XML_ENTITIES[character] ?? "",
  );
}

/** Schema.org sitemap dates are calendar dates, not timestamps. */
export function sitemapDate(
  value: Date | null | undefined,
): string | undefined {
  if (!value || Number.isNaN(value.getTime())) return undefined;

  return value.toISOString().slice(0, 10);
}

export function buildSitemap(entries: readonly SitemapEntry[]): string {
  const urls = entries
    .map(
      (entry) =>
        "  <url><loc>" +
        xmlEscape(entry.loc) +
        "</loc>" +
        (entry.lastmod ? "<lastmod>" + entry.lastmod + "</lastmod>" : "") +
        "</url>",
    )
    .join("\n");

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls +
    "\n</urlset>"
  );
}
