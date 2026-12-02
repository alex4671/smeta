/**
 * Ready-made estimate templates.
 *
 * They are plain data, not database rows: creating from a template copies the
 * sections and lines into a new estimate, so editing the estimate never
 * changes the template. Prices are examples the contractor replaces on the
 * spot, written in rubles and converted to kopeck once at module load.
 *
 * There is deliberately no normative base (ФЕР/ТЕР): the numbers are a
 * starting point for a small team, not a state-approved price list.
 */

export type TemplateItem = {
  name: string;
  unit: string;
  /** Thousandths, like the stored estimate line. */
  quantityMilli: number;
  /** Kopeck, like the stored estimate line. */
  unitPriceMinor: number;
};

export type TemplateSection = {
  title: string;
  items: readonly TemplateItem[];
};

export type EstimateTemplate = {
  id: string;
  title: string;
  description: string;
  sections: readonly TemplateSection[];
};

/** Example prices are written in rubles: replace the number, not the unit. */
const rub = (value: number) => Math.round(value * 100);
const quantity = (value: number) => Math.round(value * 1000);

export const ESTIMATE_TEMPLATES: readonly EstimateTemplate[] = [
  {
    id: "apartment",
    title: "Ремонт квартиры",
    description:
      "Косметический ремонт квартиры: демонтаж, стены, потолок, полы и мелкая электрика.",
    sections: [
      {
        title: "Демонтаж",
        items: [
          {
            name: "Демонтаж старых обоев",
            unit: "м²",
            quantityMilli: quantity(60),
            unitPriceMinor: rub(120),
          },
          {
            name: "Демонтаж напольного покрытия",
            unit: "м²",
            quantityMilli: quantity(40),
            unitPriceMinor: rub(180),
          },
          {
            name: "Демонтаж плинтуса",
            unit: "м.п.",
            quantityMilli: quantity(50),
            unitPriceMinor: rub(80),
          },
        ],
      },
      {
        title: "Стены и потолок",
        items: [
          {
            name: "Выравнивание стен штукатуркой",
            unit: "м²",
            quantityMilli: quantity(80),
            unitPriceMinor: rub(650),
          },
          {
            name: "Шпаклёвка стен под покраску",
            unit: "м²",
            quantityMilli: quantity(80),
            unitPriceMinor: rub(320),
          },
          {
            name: "Покраска стен в два слоя",
            unit: "м²",
            quantityMilli: quantity(60),
            unitPriceMinor: rub(420),
          },
          {
            name: "Поклейка обоев",
            unit: "м²",
            quantityMilli: quantity(20),
            unitPriceMinor: rub(450),
          },
          {
            name: "Шпаклёвка и покраска потолка",
            unit: "м²",
            quantityMilli: quantity(40),
            unitPriceMinor: rub(550),
          },
        ],
      },
      {
        title: "Полы",
        items: [
          {
            name: "Устройство стяжки пола",
            unit: "м²",
            quantityMilli: quantity(40),
            unitPriceMinor: rub(700),
          },
          {
            name: "Укладка ламината",
            unit: "м²",
            quantityMilli: quantity(40),
            unitPriceMinor: rub(550),
          },
          {
            name: "Монтаж плинтуса",
            unit: "м.п.",
            quantityMilli: quantity(50),
            unitPriceMinor: rub(250),
          },
        ],
      },
      {
        title: "Электрика",
        items: [
          {
            name: "Установка розетки",
            unit: "шт.",
            quantityMilli: quantity(10),
            unitPriceMinor: rub(450),
          },
          {
            name: "Установка выключателя",
            unit: "шт.",
            quantityMilli: quantity(4),
            unitPriceMinor: rub(400),
          },
          {
            name: "Установка потолочного светильника",
            unit: "шт.",
            quantityMilli: quantity(6),
            unitPriceMinor: rub(700),
          },
        ],
      },
    ],
  },
  {
    id: "bathroom",
    title: "Санузел",
    description:
      "Ремонт санузла под ключ: демонтаж, гидроизоляция, плитка и установка сантехники.",
    sections: [
      {
        title: "Демонтаж",
        items: [
          {
            name: "Демонтаж старой плитки",
            unit: "м²",
            quantityMilli: quantity(22),
            unitPriceMinor: rub(280),
          },
          {
            name: "Демонтаж сантехники",
            unit: "компл.",
            quantityMilli: quantity(1),
            unitPriceMinor: rub(2_500),
          },
        ],
      },
      {
        title: "Стены и гидроизоляция",
        items: [
          {
            name: "Гидроизоляция пола",
            unit: "м²",
            quantityMilli: quantity(6),
            unitPriceMinor: rub(450),
          },
          {
            name: "Выравнивание стен штукатуркой",
            unit: "м²",
            quantityMilli: quantity(22),
            unitPriceMinor: rub(700),
          },
          {
            name: "Укладка плитки на стены",
            unit: "м²",
            quantityMilli: quantity(22),
            unitPriceMinor: rub(900),
          },
        ],
      },
      {
        title: "Пол",
        items: [
          {
            name: "Укладка плитки на пол",
            unit: "м²",
            quantityMilli: quantity(6),
            unitPriceMinor: rub(850),
          },
          {
            name: "Затирка швов плитки",
            unit: "м²",
            quantityMilli: quantity(28),
            unitPriceMinor: rub(150),
          },
        ],
      },
      {
        title: "Сантехника",
        items: [
          {
            name: "Установка унитаза",
            unit: "шт.",
            quantityMilli: quantity(1),
            unitPriceMinor: rub(3_500),
          },
          {
            name: "Установка раковины с тумбой",
            unit: "шт.",
            quantityMilli: quantity(1),
            unitPriceMinor: rub(2_500),
          },
          {
            name: "Установка душевой кабины",
            unit: "шт.",
            quantityMilli: quantity(1),
            unitPriceMinor: rub(8_000),
          },
          {
            name: "Установка полотенцесушителя",
            unit: "шт.",
            quantityMilli: quantity(1),
            unitPriceMinor: rub(2_000),
          },
        ],
      },
    ],
  },
  {
    id: "electrical",
    title: "Электромонтаж",
    description:
      "Электрика в квартире: штробление, кабель, щит, розетки и проверка линий.",
    sections: [
      {
        title: "Подготовка",
        items: [
          {
            name: "Штробление стен под кабель",
            unit: "м.п.",
            quantityMilli: quantity(60),
            unitPriceMinor: rub(400),
          },
          {
            name: "Монтаж подрозетников",
            unit: "шт.",
            quantityMilli: quantity(20),
            unitPriceMinor: rub(250),
          },
        ],
      },
      {
        title: "Кабель и щит",
        items: [
          {
            name: "Прокладка кабеля в штробе",
            unit: "м.п.",
            quantityMilli: quantity(200),
            unitPriceMinor: rub(120),
          },
          {
            name: "Сборка и подключение электрощита",
            unit: "шт.",
            quantityMilli: quantity(1),
            unitPriceMinor: rub(4_500),
          },
        ],
      },
      {
        title: "Точки",
        items: [
          {
            name: "Установка розетки",
            unit: "шт.",
            quantityMilli: quantity(20),
            unitPriceMinor: rub(450),
          },
          {
            name: "Установка выключателя",
            unit: "шт.",
            quantityMilli: quantity(8),
            unitPriceMinor: rub(400),
          },
          {
            name: "Подключение светильника",
            unit: "шт.",
            quantityMilli: quantity(10),
            unitPriceMinor: rub(600),
          },
        ],
      },
      {
        title: "Проверка",
        items: [
          {
            name: "Прозвонка линий",
            unit: "точка",
            quantityMilli: quantity(30),
            unitPriceMinor: rub(150),
          },
          {
            name: "Замер сопротивления изоляции",
            unit: "шт.",
            quantityMilli: quantity(1),
            unitPriceMinor: rub(2_000),
          },
        ],
      },
    ],
  },
];

/** The template with this id, or null when the id is unknown. */
export function findEstimateTemplate(id: string): EstimateTemplate | null {
  return ESTIMATE_TEMPLATES.find((template) => template.id === id) ?? null;
}
