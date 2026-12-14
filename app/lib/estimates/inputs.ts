/**
 * Form parsing and validation for the estimate editor. Pure functions: the
 * route calls them, tests call them, and the rules live in one place.
 *
 * Money, quantity and percent parsing stay in the shared utils modules; this
 * module only maps form fields to the domain shape and turns a rejected value
 * into a sentence the user can act on.
 */
import { parseRubMinor } from "../utils/money";
import { parsePercentBp } from "../utils/percent";
import { parseQuantityMilli } from "../utils/quantity";
import { isBudgetVariant, type BudgetVariant } from "./variants";
import {
  lineTotalMinor,
  MAX_DISCOUNT_BASIS_POINTS,
  MAX_MARKUP_BASIS_POINTS,
  MAX_WASTE_BASIS_POINTS,
  type EstimateAdjustment,
} from "./totals";

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export type EstimateMetaInput = {
  title: string;
  number: string | null;
  documentDate: Date | null;
  validUntil: Date | null;
  /**
   * Optional so a legacy caller keeps the stored link. Null unlinks; a value
   * links and copies the card's snapshot.
   */
  clientId?: string | null;
  objectId?: string | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
};

export type EstimateItemInput = {
  name: string;
  unit: string;
  quantityMilli: number;
  unitPriceMinor: number;
  /** Material only: thousandths of material per one unit of the parent work. */
  normQuantityMilli?: number;
  /** Material only: integer basis points of waste. */
  wasteBasisPoints?: number;
  /** The owner's purchase price per unit; never shown to the client. */
  costPriceMinor?: number;
  /** Whether the line appears on the customer's page and PDF. */
  clientVisible?: boolean;
  /**
   * Material or free line only: standard | comfort | premium, or null for a
   * line common to every offer. Omitted keeps the stored group.
   */
  variantGroup?: BudgetVariant | null;
};

export type MaterialAttachmentInput = {
  normQuantityMilli: number;
  wasteBasisPoints: number;
};

export const ESTIMATE_TITLE_MAX = 200;
export const ESTIMATE_NUMBER_MAX = 60;
export const ESTIMATE_TEXT_MAX = 200;
export const ESTIMATE_ADDRESS_MAX = 300;
export const ESTIMATE_PHONE_MAX = 40;
export const ESTIMATE_NOTE_MAX = 2000;
export const SECTION_TITLE_MAX = 200;
export const ITEM_NAME_MAX = 500;
export const ITEM_UNIT_MAX = 50;

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function nullableText(formData: FormData, name: string): string | null {
  const value = text(formData, name);

  return value.length === 0 ? null : value;
}

function tooLong(value: string | null, max: number): boolean {
  return value !== null && value.length > max;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse the value of an <input type="date">, or null for an empty field. */
export function parseDateInput(value: string): ParseResult<Date | null> {
  if (value.length === 0) return { ok: true, value: null };

  const match = DATE_PATTERN.exec(value);
  if (!match) {
    return { ok: false, error: "Укажите дату в формате ГГГГ-ММ-ДД." };
  }

  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));

  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return { ok: false, error: "Такой даты нет. Проверьте день и месяц." };
  }

  return { ok: true, value: date };
}

/** The YYYY-MM-DD value an <input type="date"> expects. */
export function formatDateInput(value: Date | null): string {
  if (!value) return "";

  const year = value.getUTCFullYear().toString().padStart(4, "0");
  const month = (value.getUTCMonth() + 1).toString().padStart(2, "0");
  const day = value.getUTCDate().toString().padStart(2, "0");

  return `${year}-${month}-${day}`;
}

export function parseEstimateMeta(
  formData: FormData,
): ParseResult<EstimateMetaInput> {
  const title = text(formData, "title");

  if (title.length === 0) {
    return { ok: false, error: "Укажите название сметы." };
  }

  if (title.length > ESTIMATE_TITLE_MAX) {
    return {
      ok: false,
      error: `Название сметы не длиннее ${ESTIMATE_TITLE_MAX} символов.`,
    };
  }

  const number = nullableText(formData, "number");
  const clientId = nullableText(formData, "clientId");
  const objectId = nullableText(formData, "objectId");
  const clientName = nullableText(formData, "clientName");
  const clientPhone = nullableText(formData, "clientPhone");
  const objectName = nullableText(formData, "objectName");
  const address = nullableText(formData, "address");
  const note = nullableText(formData, "note");

  if (tooLong(number, ESTIMATE_NUMBER_MAX)) {
    return {
      ok: false,
      error: `Номер не длиннее ${ESTIMATE_NUMBER_MAX} символов.`,
    };
  }

  if (
    tooLong(clientName, ESTIMATE_TEXT_MAX) ||
    tooLong(objectName, ESTIMATE_TEXT_MAX)
  ) {
    return {
      ok: false,
      error: `Заказчик и объект не длиннее ${ESTIMATE_TEXT_MAX} символов.`,
    };
  }

  if (tooLong(clientPhone, ESTIMATE_PHONE_MAX)) {
    return {
      ok: false,
      error: `Телефон не длиннее ${ESTIMATE_PHONE_MAX} символов.`,
    };
  }

  if (tooLong(address, ESTIMATE_ADDRESS_MAX)) {
    return {
      ok: false,
      error: `Адрес не длиннее ${ESTIMATE_ADDRESS_MAX} символов.`,
    };
  }

  if (tooLong(note, ESTIMATE_NOTE_MAX)) {
    return {
      ok: false,
      error: `Примечание не длиннее ${ESTIMATE_NOTE_MAX} символов.`,
    };
  }

  const documentDate = parseDateInput(text(formData, "documentDate"));
  if (!documentDate.ok) return documentDate;

  const validUntil = parseDateInput(text(formData, "validUntil"));
  if (!validUntil.ok) return validUntil;

  return {
    ok: true,
    value: {
      title,
      number,
      documentDate: documentDate.value,
      validUntil: validUntil.value,
      clientId,
      objectId,
      clientName,
      clientPhone,
      objectName,
      address,
      note,
    },
  };
}

export function parseSectionTitle(
  formData: FormData,
  field = "title",
): ParseResult<string> {
  const title = text(formData, field);

  if (title.length === 0) {
    return { ok: false, error: "Укажите название раздела." };
  }

  if (title.length > SECTION_TITLE_MAX) {
    return {
      ok: false,
      error: `Название раздела не длиннее ${SECTION_TITLE_MAX} символов.`,
    };
  }

  return { ok: true, value: title };
}

/** A checkbox next to a hidden "0" field: the last value wins. */
function parseVisibility(formData: FormData): boolean {
  const values = formData.getAll("clientVisible");

  if (values.length === 0) return true;

  return values.at(-1) === "1";
}

function parseMaterialFields(formData: FormData): ParseResult<{
  normQuantityMilli: number;
  wasteBasisPoints: number;
}> {
  const rawNorm = text(formData, "norm");
  const normQuantityMilli =
    rawNorm.length === 0 ? 0 : parseQuantityMilli(rawNorm);

  if (normQuantityMilli === null) {
    return {
      ok: false,
      error: "Норма — число до трёх знаков после запятой, без минуса.",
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

  return { ok: true, value: { normQuantityMilli, wasteBasisPoints } };
}

export function parseItemInput(
  formData: FormData,
): ParseResult<EstimateItemInput> {
  const name = text(formData, "name");

  if (name.length === 0) {
    return { ok: false, error: "Укажите название работы или материала." };
  }

  if (name.length > ITEM_NAME_MAX) {
    return {
      ok: false,
      error: `Название позиции не длиннее ${ITEM_NAME_MAX} символов.`,
    };
  }

  const unit = text(formData, "unit");

  if (unit.length === 0) {
    return { ok: false, error: "Укажите единицу измерения." };
  }

  if (unit.length > ITEM_UNIT_MAX) {
    return {
      ok: false,
      error: `Единица измерения не длиннее ${ITEM_UNIT_MAX} символов.`,
    };
  }

  const quantityMilli = parseQuantityMilli(text(formData, "quantity"));

  if (quantityMilli === null) {
    return {
      ok: false,
      error: "Количество — число до трёх знаков после запятой, без минуса.",
    };
  }

  const unitPriceMinor = parseRubMinor(text(formData, "unitPrice"));

  if (unitPriceMinor === null) {
    return {
      ok: false,
      error: "Цена — число в рублях до двух знаков после запятой.",
    };
  }

  try {
    lineTotalMinor(quantityMilli, unitPriceMinor);
  } catch {
    return {
      ok: false,
      error: "Слишком большое количество или цена. Уменьшите значение.",
    };
  }

  // The owner-only fields are optional in the wire format. A legacy form that
  // never posts them keeps exactly the shape it always had, and the stored
  // line keeps its cost and visibility untouched.
  const hasMaterialFields =
    formData.has("norm") || formData.has("waste") || formData.has("cost");
  let normQuantityMilli: number | undefined;
  let wasteBasisPoints: number | undefined;

  if (hasMaterialFields) {
    const material = parseMaterialFields(formData);
    if (!material.ok) return material;

    normQuantityMilli = material.value.normQuantityMilli;
    wasteBasisPoints = material.value.wasteBasisPoints;
  }

  const rawCost = text(formData, "cost");
  const costPriceMinor = rawCost.length === 0 ? 0 : parseRubMinor(rawCost);

  if (formData.has("cost") && costPriceMinor === null) {
    return {
      ok: false,
      error: "Себестоимость — число в рублях до двух знаков после запятой.",
    };
  }

  // An empty value is the common group; a non-empty value must be one of the
  // three known offers. The field is optional so a legacy or offline form
  // keeps the stored group untouched.
  const rawVariantGroup = text(formData, "variantGroup");
  let variantGroup: BudgetVariant | null | undefined;

  if (formData.has("variantGroup")) {
    if (rawVariantGroup.length > 0 && !isBudgetVariant(rawVariantGroup)) {
      return { ok: false, error: "Неизвестный вариант бюджета." };
    }

    variantGroup = isBudgetVariant(rawVariantGroup) ? rawVariantGroup : null;
  }

  return {
    ok: true,
    value: {
      name,
      unit,
      quantityMilli,
      unitPriceMinor,
      ...(hasMaterialFields ? { normQuantityMilli, wasteBasisPoints } : {}),
      ...(formData.has("cost") && costPriceMinor !== null
        ? { costPriceMinor }
        : {}),
      ...(formData.has("clientVisible")
        ? { clientVisible: parseVisibility(formData) }
        : {}),
      ...(variantGroup !== undefined ? { variantGroup } : {}),
    },
  };
}

/** Parse the norm and waste when a material is attached to a work line. */
export function parseMaterialAttachment(
  formData: FormData,
): ParseResult<MaterialAttachmentInput> {
  return parseMaterialFields(formData);
}

export function parseAdjustmentInput(
  formData: FormData,
): ParseResult<EstimateAdjustment> {
  const kind = text(formData, "adjustmentKind");

  if (kind !== "none" && kind !== "discount" && kind !== "markup") {
    return { ok: false, error: "Выберите скидку, наценку или «без скидки»." };
  }

  if (kind === "none") {
    return { ok: true, value: { kind, basisPoints: 0 } };
  }

  const basisPoints = parsePercentBp(text(formData, "adjustmentPercent"));

  if (basisPoints === null) {
    return {
      ok: false,
      error: "Процент — число до двух знаков после запятой, без минуса.",
    };
  }

  if (kind === "discount" && basisPoints > MAX_DISCOUNT_BASIS_POINTS) {
    return { ok: false, error: "Скидка не может быть больше 100%." };
  }

  if (kind === "markup" && basisPoints > MAX_MARKUP_BASIS_POINTS) {
    return { ok: false, error: "Наценка не может быть больше 1000%." };
  }

  return { ok: true, value: { kind, basisPoints } };
}

export function parseReorderDirection(value: unknown): "up" | "down" | null {
  return value === "up" || value === "down" ? value : null;
}

/** The unit a fresh line starts with until the owner picks another. */
export const DEFAULT_ITEM_UNIT = "шт.";

/** One common unit list for the autocomplete; any other unit is still accepted. */
export const COMMON_UNITS = [
  DEFAULT_ITEM_UNIT,
  "м²",
  "м.п.",
  "м³",
  "компл.",
  "точка",
  "час",
] as const;
