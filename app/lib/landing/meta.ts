/**
 * The landing's search and social metadata. It lives outside the route so a
 * unit test can check the copy without booting React Router or a database.
 */
export const PRODUCT_NAME = "Смета";

export const LANDING_TITLE =
  "Смета — смета, которую заказчик согласует и оплатит";

export const LANDING_DESCRIPTION =
  "Соберите смету, отправьте заказчику ссылку и получите согласование. PDF, публичная страница, график платежей и учёт оплат. Демо без регистрации, бесплатно — три сметы.";

/** The square product icon doubles as the social preview while no artwork exists. */
const OG_IMAGE_PATH = "/icons/icon-512.png";

type LandingMetaInput = {
  /** Absolute landing URL, when the request origin is known. */
  url?: string;
};

export type LandingOffer = {
  name: string;
  /** Integer kopeck, straight from the billing catalogue. */
  priceMinor: number;
};

export type LandingFaqEntry = {
  question: string;
  answer: string;
};

/**
 * React Router's meta descriptors. Open Graph needs absolute URLs; the loader
 * supplies the canonical landing URL, and a caller without it (a unit test, an
 * error render) gets the same tags minus the absolute URL and image.
 */
export function landingMeta({ url }: LandingMetaInput = {}) {
  let canonical: string | null = null;
  let origin: string | null = null;

  if (url) {
    try {
      const parsed = new URL("/", url);
      canonical = parsed.toString();
      origin = parsed.origin;
    } catch {
      canonical = null;
    }
  }

  const image = origin ? origin + OG_IMAGE_PATH : null;

  return [
    { title: LANDING_TITLE },
    { name: "description", content: LANDING_DESCRIPTION },
    { name: "robots", content: "index, follow" },
    ...(canonical
      ? [{ tagName: "link", rel: "canonical", href: canonical }]
      : []),
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: PRODUCT_NAME },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: LANDING_TITLE },
    { property: "og:description", content: LANDING_DESCRIPTION },
    ...(canonical ? [{ property: "og:url", content: canonical }] : []),
    ...(image
      ? [
          { property: "og:image", content: image },
          { property: "og:image:alt", content: PRODUCT_NAME },
          { property: "og:image:width", content: "512" },
          { property: "og:image:height", content: "512" },
        ]
      : []),
    { name: "twitter:card", content: "summary" },
    ...(image ? [{ name: "twitter:image", content: image }] : []),
  ];
}

/**
 * The landing's schema.org graph. It describes the product, the company and
 * the price list that the page already renders; no rating, review or
 * unverified legal identity is invented.
 */
export function landingJsonLd({
  url,
  offers,
  faq,
}: {
  url: string;
  offers: readonly LandingOffer[];
  faq: readonly LandingFaqEntry[];
}) {
  let origin: string;

  try {
    origin = new URL("/", url).origin;
  } catch {
    return [];
  }

  const organizationId = origin + "/#organization";
  const websiteId = origin + "/#website";
  const applicationId = origin + "/#software";

  const organization = {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": organizationId,
    name: PRODUCT_NAME,
    url: origin + "/",
    logo: origin + OG_IMAGE_PATH,
  };

  const website = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": websiteId,
    url: origin + "/",
    name: PRODUCT_NAME,
    inLanguage: "ru-RU",
    publisher: { "@id": organizationId },
  };

  const application = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": applicationId,
    name: PRODUCT_NAME,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    inLanguage: "ru-RU",
    url: origin + "/",
    description: LANDING_DESCRIPTION,
    offers: offers.map((offer) => ({
      "@type": "Offer",
      name: offer.name,
      price: String(offer.priceMinor / 100),
      priceCurrency: "RUB",
    })),
  };

  const faqPage = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((entry) => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: entry.answer,
      },
    })),
  };

  return [
    {
      "script:ld+json": [organization, website, application, faqPage],
    },
  ];
}
