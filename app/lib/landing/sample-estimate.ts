import type {
  PdfEstimateSource,
  PdfProfileSource,
} from "../estimates/pdf-view";

/**
 * The fixed document behind the landing's "Посмотреть пример PDF" link. It is
 * rendered by the same view model and renderer as a real estimate, so the
 * sample cannot drift from what a user downloads.
 *
 * Dates are fixed (not "today") so regenerating the committed file is
 * byte-stable and the sample does not age.
 */
export const LANDING_SAMPLE_ESTIMATE: PdfEstimateSource = {
  title: "Ремонт квартиры 62 м²",
  number: "12",
  documentDate: new Date(Date.UTC(2026, 11, 2)),
  validUntil: new Date(Date.UTC(2027, 0, 15)),
  clientName: "Иван Петров",
  clientPhone: "+7 900 123-45-67",
  objectName: "Квартира, 62 м²",
  address: "Москва, ул. Ленина, 14, кв. 56",
  note: "Цены действительны до 15.01.2027. Материалы закупаются отдельно по согласованию.",
  createdAt: new Date(Date.UTC(2026, 11, 2)),
  adjustment: { kind: "none", basisPoints: 0 },
  sections: [
    {
      title: "Подготовительные работы",
      items: [
        {
          name: "Демонтаж старых обоев",
          unit: "м²",
          quantityMilli: 62_000,
          unitPriceMinor: 15_000,
        },
        {
          name: "Демонтаж плинтуса",
          unit: "м.п.",
          quantityMilli: 48_000,
          unitPriceMinor: 8_000,
        },
      ],
    },
    {
      title: "Стены",
      items: [
        {
          name: "Штукатурка стен по маякам",
          unit: "м²",
          quantityMilli: 42_000,
          unitPriceMinor: 85_000,
        },
        {
          name: "Шпаклёвка стен под покраску",
          unit: "м²",
          quantityMilli: 42_000,
          unitPriceMinor: 45_000,
        },
        {
          name: "Поклейка обоев",
          unit: "м²",
          quantityMilli: 38_000,
          unitPriceMinor: 60_000,
        },
      ],
    },
    {
      title: "Полы",
      items: [
        {
          name: "Укладка ламината",
          unit: "м²",
          quantityMilli: 34_000,
          unitPriceMinor: 70_000,
        },
        {
          name: "Монтаж плинтуса",
          unit: "м.п.",
          quantityMilli: 48_000,
          unitPriceMinor: 25_000,
        },
      ],
    },
    {
      title: "Санузел",
      items: [
        {
          name: "Укладка плитки на стены",
          unit: "м²",
          quantityMilli: 18_000,
          unitPriceMinor: 120_000,
        },
        {
          name: "Укладка плитки на пол",
          unit: "м²",
          quantityMilli: 4_000,
          unitPriceMinor: 110_000,
        },
        {
          name: "Монтаж инсталляции",
          unit: "компл.",
          quantityMilli: 1_000,
          unitPriceMinor: 650_000,
        },
      ],
    },
  ],
};

/** A demo contractor with contacts, but no uploaded logo. */
export const LANDING_SAMPLE_PROFILE: PdfProfileSource = {
  displayName: "Бригада «Ровно»",
  phone: "+7 900 123-45-67",
  email: "hello@rovno.example",
  address: "Москва, ул. Строителей, 7",
  logoDataUrl: null,
};
