/**
 * Form parsing for the price list. Pure functions, like the estimate editor's
 * inputs: the route maps a rejected value to a sentence, the catalogue stores
 * the parsed shape.
 */
import type { ParseResult } from "../estimates/inputs";
import { MAX_WASTE_BASIS_POINTS } from "../estimates/totals";
import { parseRubMinor } from "../utils/money";
import { parsePercentBp } from "../utils/percent";
import { parseQuantityMilli } from "../utils/quantity";
import {
  isPriceItemKind,
  normalizePriceItemCategory,
  type PriceItemKind,
} from "./price-items";

export type PriceItemInput = {
  kind: PriceItemKind;
  name: string;
  unit: string;
  priceMinor: number;
  costMinor: number;
  category: string;
  sku: string | null;
  supplier: string | null;
};

export type BulkPriceItemInput = {
  priceMinor?: number;
  category?: string;
};

export type WorkMaterialInput = {
  materialPriceItemId: string;
  normQuantityMilli: number;
  wasteBasisPoints: number;
  costMinor: number | null;
  supplier: string | null;
};

export const PRICE_ITEM_NAME_MAX = 500;
export const PRICE_ITEM_UNIT_MAX = 50;
export const PRICE_ITEM_CATEGORY_MAX = 100;
export const PRICE_ITEM_SKU_MAX = 100;
export const PRICE_ITEM_SUPPLIER_MAX = 200;

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function nullableText(formData: FormData, name: string): string | null {
  const value = text(formData, name);

  return value.length === 0 ? null : value;
}

export function parsePriceItemInput(
  formData: FormData,
): ParseResult<PriceItemInput> {
  const kind = text(formData, "kind");

  if (!isPriceItemKind(kind)) {
    return {
      ok: false,
      error: "Выберите вид позиции: работа или материал.",
    };
  }

  const name = text(formData, "name");

  if (name.length === 0) {
    return { ok: false, error: "Укажите название позиции." };
  }

  if (name.length > PRICE_ITEM_NAME_MAX) {
    return {
      ok: false,
      error: `Название позиции не длиннее ${PRICE_ITEM_NAME_MAX} символов.`,
    };
  }

  const unit = text(formData, "unit");

  if (unit.length === 0) {
    return { ok: false, error: "Укажите единицу измерения." };
  }

  if (unit.length > PRICE_ITEM_UNIT_MAX) {
    return {
      ok: false,
      error: `Единица измерения не длиннее ${PRICE_ITEM_UNIT_MAX} символов.`,
    };
  }

  const priceMinor = parseRubMinor(text(formData, "price"));

  if (priceMinor === null) {
    return {
      ok: false,
      error: "Цена — число в рублях до двух знаков после запятой.",
    };
  }

  const rawCost = text(formData, "cost");
  const costMinor = rawCost.length === 0 ? 0 : parseRubMinor(rawCost);

  if (costMinor === null) {
    return {
      ok: false,
      error: "Себестоимость — число в рублях до двух знаков после запятой.",
    };
  }

  const category = normalizePriceItemCategory(text(formData, "category"));

  if (category.length > PRICE_ITEM_CATEGORY_MAX) {
    return {
      ok: false,
      error: `Категория не длиннее ${PRICE_ITEM_CATEGORY_MAX} символов.`,
    };
  }

  const sku = nullableText(formData, "sku");
  const supplier = nullableText(formData, "supplier");

  if (sku !== null && sku.length > PRICE_ITEM_SKU_MAX) {
    return {
      ok: false,
      error: `Артикул не длиннее ${PRICE_ITEM_SKU_MAX} символов.`,
    };
  }

  if (supplier !== null && supplier.length > PRICE_ITEM_SUPPLIER_MAX) {
    return {
      ok: false,
      error: `Поставщик не длиннее ${PRICE_ITEM_SUPPLIER_MAX} символов.`,
    };
  }

  return {
    ok: true,
    value: {
      kind,
      name,
      unit,
      priceMinor,
      costMinor,
      category,
      sku,
      supplier,
    },
  };
}

/**
 * A mass edit changes the price, the category, or both. An empty field means
 * "leave it as it is", so the form can update fifty rows without rewriting
 * every value.
 */
export function parseBulkPriceItemInput(
  formData: FormData,
): ParseResult<BulkPriceItemInput> {
  const rawPrice = text(formData, "price");
  const rawCategory = text(formData, "category");
  const value: BulkPriceItemInput = {};

  if (rawPrice.length > 0) {
    const priceMinor = parseRubMinor(rawPrice);

    if (priceMinor === null) {
      return {
        ok: false,
        error: "Цена — число в рублях до двух знаков после запятой.",
      };
    }

    value.priceMinor = priceMinor;
  }

  if (rawCategory.length > 0) {
    const category = normalizePriceItemCategory(rawCategory);

    if (category.length > PRICE_ITEM_CATEGORY_MAX) {
      return {
        ok: false,
        error: `Категория не длиннее ${PRICE_ITEM_CATEGORY_MAX} символов.`,
      };
    }

    value.category = category;
  }

  if (value.priceMinor === undefined && value.category === undefined) {
    return { ok: false, error: "Укажите новую цену или категорию." };
  }

  return { ok: true, value };
}

/**
 * Parse the "material of a work" form: the chosen material, its norm per unit
 * of the work and the waste percentage. Cost and supplier are optional
 * overrides; an empty field follows the material position.
 */
export function parseWorkMaterialInput(
  formData: FormData,
): ParseResult<WorkMaterialInput> {
  const materialPriceItemId = text(formData, "materialPriceItemId");

  if (materialPriceItemId.length === 0) {
    return { ok: false, error: "Выберите материал." };
  }

  const rawNorm = text(formData, "norm");
  const normQuantityMilli =
    rawNorm.length === 0 ? 1_000 : parseQuantityMilli(rawNorm);

  if (normQuantityMilli === null || normQuantityMilli === 0) {
    return {
      ok: false,
      error: "Норма — число больше нуля, до трёх знаков после запятой.",
    };
  }

  const rawWaste = text(formData, "waste");
  const wasteBasisPoints = rawWaste.length === 0 ? 0 : parsePercentBp(rawWaste);

  if (wasteBasisPoints === null) {
    return {
      ok: false,
      error: "Отходы — процент до двух знаков после запятой, без минуса.",
    };
  }

  if (wasteBasisPoints > MAX_WASTE_BASIS_POINTS) {
    return { ok: false, error: "Отходы не могут быть больше 100%." };
  }

  const rawCost = text(formData, "cost");
  const costMinor = rawCost.length === 0 ? null : parseRubMinor(rawCost);

  if (costMinor === null && rawCost.length > 0) {
    return {
      ok: false,
      error: "Закупочная цена — число в рублях до двух знаков после запятой.",
    };
  }

  const supplier = nullableText(formData, "supplier");

  if (supplier !== null && supplier.length > PRICE_ITEM_SUPPLIER_MAX) {
    return {
      ok: false,
      error: `Поставщик не длиннее ${PRICE_ITEM_SUPPLIER_MAX} символов.`,
    };
  }

  return {
    ok: true,
    value: {
      materialPriceItemId,
      normQuantityMilli,
      wasteBasisPoints,
      costMinor,
      supplier,
    },
  };
}
