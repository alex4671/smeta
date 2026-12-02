/**
 * The landing's search and social metadata. It lives outside the route so a
 * unit test can check the copy without booting React Router or a database.
 */
export const PRODUCT_NAME = "Смета";

export const LANDING_TITLE = "Смета — КП и сметы для бригады за 5 минут";

export const LANDING_DESCRIPTION =
  "Смета и КП для бригады за 5 минут: считайте с телефона, отправляйте аккуратный PDF и ссылку заказчику. Без обучения и нормативных баз. 1 990 ₽/мес.";

type LandingMetaInput = {
  /** Absolute landing URL, when the request origin is known. */
  url?: string;
};

/**
 * React Router's meta descriptors. Open Graph needs absolute URLs; the loader
 * supplies one from the request, and a caller without it (a unit test, an
 * error render) gets the same tags minus og:url.
 */
export function landingMeta({ url }: LandingMetaInput = {}) {
  return [
    { title: LANDING_TITLE },
    { name: "description", content: LANDING_DESCRIPTION },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: PRODUCT_NAME },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: LANDING_TITLE },
    { property: "og:description", content: LANDING_DESCRIPTION },
    ...(url ? [{ property: "og:url", content: url }] : []),
    { name: "twitter:card", content: "summary" },
  ];
}
