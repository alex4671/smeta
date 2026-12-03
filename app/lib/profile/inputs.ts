/**
 * Form parsing for the contractor profile. The rules stay in a pure module so
 * the route and the tests agree on the same limits and messages.
 *
 * Terms and requisites are validated by the shared document-terms module; the
 * profile only owns the contact fields on top of that common shape.
 */
import {
  DOCUMENT_TERMS_FIELDS,
  parseDocumentTerms,
  type DocumentTermsInput,
} from "../estimates/terms";
import { findRegion } from "../price-index/regions";

export type ProfileParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export type ContractorProfileInput = {
  displayName: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  /**
   * A federal-subject code, or null when the contractor opts out. Optional so
   * the pre-index callers (and their tests) keep compiling; a missing value
   * reads as "no region".
   */
  region?: string | null;
} & Partial<DocumentTermsInput>;

export const PROFILE_NAME_MAX = 200;
export const PROFILE_PHONE_MAX = 40;
export const PROFILE_EMAIL_MAX = 200;
export const PROFILE_ADDRESS_MAX = 300;
export const PROFILE_LOGO_MAX_LABEL = "200 КБ";

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function nullableText(formData: FormData, name: string): string | null {
  const value = text(formData, name);

  return value.length === 0 ? null : value;
}

export function parseProfileInput(
  formData: FormData,
): ProfileParseResult<ContractorProfileInput> {
  const displayName = text(formData, "displayName");

  if (displayName.length === 0) {
    return { ok: false, error: "Укажите название исполнителя." };
  }

  if (displayName.length > PROFILE_NAME_MAX) {
    return {
      ok: false,
      error: `Название не длиннее ${PROFILE_NAME_MAX} символов.`,
    };
  }

  const phone = nullableText(formData, "phone");

  if (phone !== null && phone.length > PROFILE_PHONE_MAX) {
    return {
      ok: false,
      error: `Телефон не длиннее ${PROFILE_PHONE_MAX} символов.`,
    };
  }

  const email = nullableText(formData, "email");

  if (email !== null && email.length > PROFILE_EMAIL_MAX) {
    return {
      ok: false,
      error: `Почта не длиннее ${PROFILE_EMAIL_MAX} символов.`,
    };
  }

  const address = nullableText(formData, "address");

  if (address !== null && address.length > PROFILE_ADDRESS_MAX) {
    return {
      ok: false,
      error: `Адрес не длиннее ${PROFILE_ADDRESS_MAX} символов.`,
    };
  }

  const terms = parseDocumentTerms(formData);

  if (!terms.ok) return { ok: false, error: terms.error };

  // The profile form always submits the shared document-terms fields, so the
  // saved row gets the full set. A contact-only caller keeps the slimmer
  // shape; saveProfile writes nulls for the fields it did not receive, which
  // is the same legacy behaviour.
  const hasTerms = DOCUMENT_TERMS_FIELDS.some((field) => formData.has(field));

  const rawRegion = text(formData, "region");
  const region = rawRegion.length === 0 ? null : findRegion(rawRegion)?.code;

  if (rawRegion.length > 0 && !region) {
    return { ok: false, error: "Выберите регион из списка." };
  }

  return {
    ok: true,
    value: {
      displayName,
      phone,
      email,
      address,
      region: region ?? null,
      ...(hasTerms ? terms.value : {}),
    },
  };
}
