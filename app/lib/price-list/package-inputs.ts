/**
 * Form parsing for work packages. Pure, like the price-item inputs: a route
 * turns a rejected value into a sentence, the package module stores the
 * parsed shape.
 */
import type { ParseResult } from "../estimates/inputs";
import { parseQuantityMilli } from "../utils/quantity";
import { normalizePriceItemCategory } from "./price-items";

export type PricePackageMetaForm = {
  name: string;
  description: string;
  category: string;
};

export const PACKAGE_NAME_MAX = 120;
export const PACKAGE_DESCRIPTION_MAX = 1000;
export const PACKAGE_CATEGORY_MAX = 100;

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

export function parsePricePackageMeta(
  formData: FormData,
): ParseResult<PricePackageMetaForm> {
  const name = text(formData, "name");

  if (name.length === 0) {
    return { ok: false, error: "Укажите название пакета." };
  }

  if (name.length > PACKAGE_NAME_MAX) {
    return {
      ok: false,
      error: `Название пакета не длиннее ${PACKAGE_NAME_MAX} символов.`,
    };
  }

  const description = text(formData, "description");

  if (description.length > PACKAGE_DESCRIPTION_MAX) {
    return {
      ok: false,
      error: `Описание не длиннее ${PACKAGE_DESCRIPTION_MAX} символов.`,
    };
  }

  const category = normalizePriceItemCategory(text(formData, "category"));

  if (category.length > PACKAGE_CATEGORY_MAX) {
    return {
      ok: false,
      error: `Категория не длиннее ${PACKAGE_CATEGORY_MAX} символов.`,
    };
  }

  return { ok: true, value: { name, description, category } };
}

/**
 * A package line quantity is the quantity the inserted estimate line starts
 * with. Zero is allowed: a package may carry a placeholder line the contractor
 * fills in later, exactly like a zero estimate line.
 */
export function parsePackageQuantity(
  formData: FormData,
  field = "quantity",
): ParseResult<number> {
  const raw = text(formData, field);

  if (raw.length === 0) {
    return { ok: false, error: "Укажите количество." };
  }

  const quantityMilli = parseQuantityMilli(raw);

  if (quantityMilli === null) {
    return {
      ok: false,
      error: "Количество — число до трёх знаков после запятой.",
    };
  }

  return { ok: true, value: quantityMilli };
}
