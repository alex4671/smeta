import { GUIDES } from "../../content/guides";
import type { Guide } from "../../content/guides/types";

/**
 * Search metadata and the schema.org graph for a content page.
 *
 * The canonical is normalized here as a second line of defence: a route
 * already passes canonicalUrl(), but a future caller with a UTM-tagged URL
 * must not create a duplicate document.
 */

const SITE = "Смета";
const OG_IMAGE_PATH = "/icons/icon-512.png";

function normaliseCanonical(url: string): string | null {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.search = "";
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";

    return parsed.toString();
  } catch {
    return null;
  }
}

function contentTitle(guide: Guide): string {
  return guide.title;
}

export function contentMeta({ url, guide }: { url: string; guide: Guide }) {
  const canonical = normaliseCanonical(url);
  const title = contentTitle(guide);
  const description = guide.description;
  const origin = canonical ? new URL(canonical).origin : null;
  const image = origin ? origin + OG_IMAGE_PATH : null;

  return [
    { title },
    { name: "description", content: description },
    { name: "robots", content: "index, follow" },
    ...(canonical
      ? [{ tagName: "link", rel: "canonical", href: canonical }]
      : []),
    { property: "og:type", content: "article" },
    { property: "og:site_name", content: SITE },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    ...(canonical ? [{ property: "og:url", content: canonical }] : []),
    ...(image
      ? [
          { property: "og:image", content: image },
          { property: "og:image:alt", content: SITE },
          { property: "og:image:width", content: "512" },
          { property: "og:image:height", content: "512" },
        ]
      : []),
    { name: "twitter:card", content: "summary" },
    ...(image ? [{ name: "twitter:image", content: image }] : []),
  ];
}

/** The Article, FAQPage and BreadcrumbList nodes for one guide. */
export function contentJsonLd({ url, guide }: { url: string; guide: Guide }) {
  const canonical = normaliseCanonical(url);

  if (!canonical) return [];

  const origin = new URL(canonical).origin;
  const organizationId = origin + "/#organization";

  const article = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: guide.h1,
    description: guide.description,
    inLanguage: "ru-RU",
    datePublished: guide.publishedAt,
    dateModified: guide.updatedAt,
    author: {
      "@type": "Organization",
      name: guide.author,
    },
    publisher: {
      "@type": "Organization",
      "@id": organizationId,
      name: SITE,
      logo: origin + OG_IMAGE_PATH,
    },
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": canonical,
    },
  };

  const faqPage =
    guide.faq.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: guide.faq.map((entry) => ({
            "@type": "Question",
            name: entry.question,
            acceptedAnswer: {
              "@type": "Answer",
              text: entry.answer,
            },
          })),
        }
      : null;

  const breadcrumbList = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: guide.breadcrumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: new URL(crumb.path, origin).toString(),
    })),
  };

  return [article, ...(faqPage ? [faqPage] : []), breadcrumbList];
}

/**
 * The SoftwareApplication node for a page that sells the editor itself. It
 * uses the same @id as the landing graph, so search engines read one product,
 * not two. Offers come from the billing catalogue; a page never repeats a
 * hand-written price that could drift from checkout.
 */
export function softwareApplicationJsonLd({
  url,
  description,
  offers,
}: {
  url: string;
  description: string;
  offers: readonly { name: string; priceMinor: number }[];
}) {
  let canonical: string;

  try {
    const parsed = new URL(url);
    canonical = parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }

  const origin = new URL(canonical).origin;

  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": origin + "/#software",
    name: SITE,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    inLanguage: "ru-RU",
    url: canonical,
    description,
    offers: offers.map((offer) => ({
      "@type": "Offer",
      name: offer.name,
      price: String(offer.priceMinor / 100),
      priceCurrency: "RUB",
    })),
  };
}

/**
 * The sitemap rows for every guide. The dates are ISO calendar dates already,
 * which is exactly the format a sitemap <lastmod> wants.
 */
export function contentSitemapEntries(origin: string) {
  const base = origin.replace(/\/+$/, "");

  return GUIDES.map((guide) => ({
    loc: base + guide.path,
    lastmod: guide.updatedAt,
  }));
}
