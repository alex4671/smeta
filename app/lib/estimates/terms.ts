/**
 * Document terms and requisites: what the PDF says around the estimate table.
 *
 * A profile owns the default wording; one estimate may override any field and
 * leave the rest inherited. The resolver is pure, so the PDF view model and
 * the editor panel read exactly the same values, and an empty override is an
 * inheritance, not an empty sentence.
 */

export type TermField =
  | "termsIncluded"
  | "termsExcluded"
  | "termsDates"
  | "termsPayment"
  | "termsWarranty"
  | "termsForceMajeure";

export type RequisiteField =
  | "legalName"
  | "inn"
  | "ogrn"
  | "bankName"
  | "bankAccount"
  | "bankBik"
  | "bankCorrAccount";

export type DocumentTermsField = TermField | RequisiteField;

export type DocumentTermsInput = Record<DocumentTermsField, string | null>;
export type DocumentTermsOverrides = Partial<DocumentTermsInput>;

export type DocumentTermsProfile = Partial<DocumentTermsInput> & {
  displayName?: string | null;
  signatureDataUrl?: string | null;
  stampDataUrl?: string | null;
};

export type DocumentTermDefinition = {
  field: TermField;
  label: string;
  placeholder: string;
  max: number;
};

export type DocumentRequisiteDefinition = {
  field: RequisiteField;
  label: string;
  placeholder: string;
  max: number;
};

export const TERM_FIELDS: readonly DocumentTermDefinition[] = [
  {
    field: "termsIncluded",
    label: "Что входит в стоимость",
    placeholder: "Работы и материалы по смете, вывоз мусора, уборка.",
    max: 2000,
  },
  {
    field: "termsExcluded",
    label: "Что не входит в стоимость",
    placeholder: "Демонтаж сверх сметы, доставка за пределы города.",
    max: 2000,
  },
  {
    field: "termsDates",
    label: "Сроки выполнения",
    placeholder: "Начало через 5 дней после аванса, срок 30 рабочих дней.",
    max: 2000,
  },
  {
    field: "termsPayment",
    label: "Порядок оплаты",
    placeholder: "Аванс 50%, 40% по этапам, 10% после приёмки.",
    max: 2000,
  },
  {
    field: "termsWarranty",
    label: "Гарантия",
    placeholder: "12 месяцев на работы с даты подписания акта.",
    max: 2000,
  },
  {
    field: "termsForceMajeure",
    label: "Форс-мажор",
    placeholder: "Сроки сдвигаются при обстоятельствах вне контроля сторон.",
    max: 2000,
  },
];

export const REQUISITE_FIELDS: readonly DocumentRequisiteDefinition[] = [
  {
    field: "legalName",
    label: "Исполнитель",
    placeholder: "ИП Иванов Иван Иванович",
    max: 300,
  },
  { field: "inn", label: "ИНН", placeholder: "7701234567", max: 200 },
  {
    field: "ogrn",
    label: "ОГРН / ОГРНИП",
    placeholder: "321770000000001",
    max: 200,
  },
  { field: "bankName", label: "Банк", placeholder: "Т-Банк", max: 300 },
  {
    field: "bankAccount",
    label: "Расчётный счёт",
    placeholder: "40802810000000000001",
    max: 200,
  },
  { field: "bankBik", label: "БИК", placeholder: "044525974", max: 200 },
  {
    field: "bankCorrAccount",
    label: "Корреспондентский счёт",
    placeholder: "30101810145250000974",
    max: 200,
  },
];

export const DOCUMENT_TERMS_FIELDS: readonly DocumentTermsField[] = [
  ...TERM_FIELDS.map((definition) => definition.field),
  ...REQUISITE_FIELDS.map((definition) => definition.field),
];

const DEFINITIONS = new Map<
  DocumentTermsField,
  DocumentTermDefinition | DocumentRequisiteDefinition
>(
  [...TERM_FIELDS, ...REQUISITE_FIELDS].map((definition) => [
    definition.field,
    definition,
  ]),
);

function trimmed(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;

  const result = value.trim();

  return result.length === 0 ? null : result;
}

export type ResolvedTerm = {
  field: TermField;
  label: string;
  text: string;
};

export type ResolvedRequisite = {
  field: RequisiteField;
  label: string;
  value: string;
};

export type ResolvedDocumentTerms = {
  terms: ResolvedTerm[];
  requisites: ResolvedRequisite[];
  signatureDataUrl: string | null;
  stampDataUrl: string | null;
  hasTerms: boolean;
  hasRequisites: boolean;
  hasSignature: boolean;
  hasStamp: boolean;
};

function inherited(
  field: DocumentTermsField,
  overrides: DocumentTermsOverrides,
  profile: DocumentTermsProfile | null,
): string | null {
  return trimmed(overrides[field]) ?? trimmed(profile?.[field]) ?? null;
}

/**
 * Merge the profile defaults with one estimate's overrides. The legal name
 * falls back to the profile's display name, so a contractor who never fills a
 * formal name still has an identifiable executor in the requisites block.
 */
export function resolveDocumentTerms(
  overrides: DocumentTermsOverrides,
  profile: DocumentTermsProfile | null,
): ResolvedDocumentTerms {
  const terms: ResolvedTerm[] = [];
  const requisites: ResolvedRequisite[] = [];

  for (const definition of TERM_FIELDS) {
    const text = inherited(definition.field, overrides, profile);

    if (text !== null) {
      terms.push({ field: definition.field, label: definition.label, text });
    }
  }

  for (const definition of REQUISITE_FIELDS) {
    const value =
      definition.field === "legalName"
        ? (inherited("legalName", overrides, profile) ??
          trimmed(profile?.displayName))
        : inherited(definition.field, overrides, profile);

    if (value !== null) {
      requisites.push({
        field: definition.field,
        label: definition.label,
        value,
      });
    }
  }

  const signatureDataUrl = trimmed(profile?.signatureDataUrl);
  const stampDataUrl = trimmed(profile?.stampDataUrl);

  return {
    terms,
    requisites,
    signatureDataUrl,
    stampDataUrl,
    hasTerms: terms.length > 0,
    hasRequisites: requisites.length > 0,
    hasSignature: signatureDataUrl !== null,
    hasStamp: stampDataUrl !== null,
  };
}

export type DocumentTermsParseResult =
  | { ok: true; value: DocumentTermsInput }
  | { ok: false; error: string };

function formText(formData: FormData, field: string): string | null {
  const value = formData.get(field);

  return typeof value === "string" ? trimmed(value) : null;
}

/** Validate the editor/profile form into the full column set. */
export function parseDocumentTerms(
  formData: FormData,
): DocumentTermsParseResult {
  const value = {} as DocumentTermsInput;

  for (const field of DOCUMENT_TERMS_FIELDS) {
    const raw = formText(formData, field);
    const definition = DEFINITIONS.get(field);

    if (raw !== null && definition && raw.length > definition.max) {
      return {
        ok: false,
        error: `${definition.label} не длиннее ${definition.max} символов.`,
      };
    }

    value[field] = raw;
  }

  return { ok: true, value };
}

/** A value that reads well as a placeholder in the override panel. */
export function termsProfileHint(
  profile: DocumentTermsProfile | null,
): Record<string, string> {
  const hints: Record<string, string> = {};

  for (const definition of [...TERM_FIELDS, ...REQUISITE_FIELDS]) {
    const value =
      definition.field === "legalName"
        ? (trimmed(profile?.legalName) ?? trimmed(profile?.displayName))
        : trimmed(profile?.[definition.field]);

    hints[definition.field] = value ?? definition.placeholder;
  }

  return hints;
}
