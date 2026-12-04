import type { EntitlementFeature } from "./entitlements";

/** The six capabilities the money cycle and the wider editor keep behind Про. */
export const GATED_FEATURES = [
  "variants",
  "materials",
  "approval",
  "act",
  "payments",
  "photos",
] as const satisfies readonly EntitlementFeature[];

export type GatedFeature = (typeof GATED_FEATURES)[number];

/**
 * Owner-facing copy for a plan refusal. It names the capability, not a price
 * or a trial: the catalogue owns the offer, and this text only tells the user
 * which paid feature they asked for and where to compare plans.
 */
export const FEATURE_GATE_COPY: Record<
  GatedFeature,
  { title: string; hint: string }
> = {
  variants: {
    title: "Варианты бюджета",
    hint: "Варианты бюджета доступны на тарифе «Про». Уже сохранённые сметы остаются открытыми и скачиваются.",
  },
  materials: {
    title: "Материалы и себестоимость",
    hint: "Материалы, себестоимость и закупки доступны на тарифе «Про». Уже созданные позиции и документы остаются доступными.",
  },
  approval: {
    title: "Согласование и договоры",
    hint: "Согласование, договоры и публичная подпись доступны на тарифе «Про». Старые документы остаются открытыми и скачиваются.",
  },
  act: {
    title: "Акты выполненных работ",
    hint: "Акты доступны на тарифе «Про». Сформированные ранее акты остаются открытыми и скачиваются.",
  },
  payments: {
    title: "Платежи и счета",
    hint: "График платежей, счета и онлайн-оплата доступны на тарифе «Про». Ранее выставленные счета и платежи остаются открытыми.",
  },
  photos: {
    title: "Фотоотчёт",
    hint: "Фотоотчёт доступен на тарифе «Про». Загруженные ранее фотографии остаются доступными.",
  },
};
