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

/**
 * React Router's meta descriptors. Open Graph needs absolute URLs; the loader
 * supplies one from the request, and a caller without it (a unit test, an
 * error render) gets the same tags minus the absolute URL and image.
 */
export function landingMeta({ url }: LandingMetaInput = {}) {
  const origin = url ? new URL(url).origin : null;
  const image = origin ? origin + OG_IMAGE_PATH : null;

  return [
    { title: LANDING_TITLE },
    { name: "description", content: LANDING_DESCRIPTION },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: PRODUCT_NAME },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: LANDING_TITLE },
    { property: "og:description", content: LANDING_DESCRIPTION },
    ...(url ? [{ property: "og:url", content: url }] : []),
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
