import { formatRub } from "../utils/money";
import { formatRuDate } from "../utils/dates";

/**
 * Search and social metadata for the public price index. Kept out of the
 * routes so the copy and the noindex rule can be tested without React Router.
 *
 * A page with no publishable figure is still readable, but it must not be
 * indexed: it would be a thin page about a category the service cannot yet
 * describe.
 */

const SITE = "Смета";

/**
 * Cities whose prepositional form is short and natural in a title. Every other
 * region uses the safe «в регионе X» wording, which stays grammatical for the
 * long official names (republics, autonomous okrugs, oblasts).
 */
const CITY_IN = new Map([
  ["Москва", "Москве"],
  ["Санкт-Петербург", "Санкт-Петербурге"],
  ["Севастополь", "Севастополе"],
]);

export function priceIndexRegionPhrase(regionName: string): string {
  const city = CITY_IN.get(regionName);

  return city ? "в " + city : "в регионе " + regionName;
}

function canonical(url: string) {
  return { tagName: "link", rel: "canonical", href: url };
}

function robots(published: boolean) {
  return {
    name: "robots",
    content: published ? "index, follow" : "noindex, follow",
  };
}

function social(title: string, description: string, url: string) {
  return [
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: SITE },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:url", content: url },
    { name: "twitter:card", content: "summary" },
  ];
}

export function priceIndexIndexMeta({
  url,
  published,
}: {
  url: string;
  published: boolean;
}) {
  const title = "Индекс цен на ремонтные работы по регионам — Смета";
  const description =
    "Медианные цены на ремонтные работы по регионам России: категории, единицы измерения, диапазон половины цен и число наблюдений. Данные обезличены.";

  return [
    { title },
    { name: "description", content: description },
    robots(published),
    canonical(url),
    ...social(title, description, url),
  ];
}

export function priceIndexRegionMeta({
  regionName,
  url,
  published,
}: {
  regionName: string;
  url: string;
  published: boolean;
}) {
  const title = published
    ? `Цены на ремонт в регионе ${regionName} по категориям — Смета`
    : `Цены на ремонт в регионе ${regionName} — мало данных`;
  const description = published
    ? `Медианные цены на работы в регионе ${regionName}: категории, единицы измерения и число наблюдений. Данные обновляются по расписанию.`
    : `По региону ${regionName} пока мало наблюдений, чтобы показать цены. Индекс публикуется только при достаточной выборке.`;

  return [
    { title },
    { name: "description", content: description },
    robots(published),
    canonical(url),
    ...social(title, description, url),
  ];
}

export function priceIndexCategoryMeta({
  regionName,
  categoryLabel,
  url,
  published,
  unit,
  medianMinor,
  p25Minor,
  p75Minor,
  sampleCount,
  updatedAt,
}: {
  regionName: string;
  categoryLabel: string;
  url: string;
  published: boolean;
  unit?: string;
  medianMinor?: number;
  p25Minor?: number;
  p75Minor?: number;
  sampleCount?: number;
  updatedAt?: Date | null;
}) {
  const hasFigures =
    published &&
    unit !== undefined &&
    medianMinor !== undefined &&
    p25Minor !== undefined &&
    p75Minor !== undefined &&
    sampleCount !== undefined;

  // The category label is a noun phrase ("Укладка плитки"), so front-loading
  // it avoids the old "Цены на Укладка плитки" agreement bug for every label.
  const where = priceIndexRegionPhrase(regionName);
  const title = hasFigures
    ? `${categoryLabel} ${where} — цены за ${unit}`
    : `${categoryLabel} ${where} — мало данных`;

  const description = hasFigures
    ? `Медиана ${formatRub(medianMinor)} за ${unit} по ${sampleCount} наблюдениям. Половина цен в диапазоне ${formatRub(p25Minor)}–${formatRub(p75Minor)}.${
        updatedAt ? ` Обновлено ${formatRuDate(updatedAt)}.` : ""
      }`
    : `По категории «${categoryLabel}» в регионе ${regionName} пока мало наблюдений, чтобы показать цену. Индекс публикуется только при достаточной выборке.`;

  return [
    { title },
    { name: "description", content: description },
    robots(hasFigures),
    canonical(url),
    ...social(title, description, url),
  ];
}
