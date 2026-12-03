/**
 * Form parsing for the public page, its reviews and its lead form. Pure
 * rules: the routes and the tests agree on the same limits and sentences.
 *
 * The lead form has a hidden trap field. A browser user never fills it; a
 * form-filling bot usually does, and the route answers it exactly like a real
 * submission without writing a row.
 */

import { validateSlug } from "./slug";

export const PAGE_DESCRIPTION_MAX = 1000;
export const REVIEW_AUTHOR_MAX = 100;
export const REVIEW_TEXT_MAX = 2000;
export const LEAD_NAME_MAX = 100;
export const LEAD_PHONE_MAX = 40;
export const LEAD_MESSAGE_MAX = 2000;
export const LEAD_SOURCE_MAX = 100;

export const SPAM_TRAP_FIELD = "website";

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function checked(formData: FormData, name: string): boolean {
  const value = formData.get(name);

  return value === "1" || value === "on" || value === "true";
}

function tooLong(value: string, max: number): boolean {
  return value.length > max;
}

export type PageSettingsInput = {
  slug: string;
  description: string;
  enabled: boolean;
  showPrices: boolean;
  showPortfolio: boolean;
  showReviews: boolean;
  showContacts: boolean;
  showLeadForm: boolean;
  showPhone: boolean;
  showEmail: boolean;
  showAddress: boolean;
};

export function parsePageSettings(
  formData: FormData,
): ParseResult<PageSettingsInput> {
  const slug = validateSlug(text(formData, "slug"));

  if (!slug.ok) return slug;

  const description = text(formData, "description");

  if (tooLong(description, PAGE_DESCRIPTION_MAX)) {
    return {
      ok: false,
      error: "Описание не длиннее " + PAGE_DESCRIPTION_MAX + " символов.",
    };
  }

  return {
    ok: true,
    value: {
      slug: slug.slug,
      description,
      enabled: checked(formData, "enabled"),
      showPrices: checked(formData, "showPrices"),
      showPortfolio: checked(formData, "showPortfolio"),
      showReviews: checked(formData, "showReviews"),
      showContacts: checked(formData, "showContacts"),
      showLeadForm: checked(formData, "showLeadForm"),
      showPhone: checked(formData, "showPhone"),
      showEmail: checked(formData, "showEmail"),
      showAddress: checked(formData, "showAddress"),
    },
  };
}

export type ReviewInput = {
  authorName: string;
  text: string;
};

export function parseReviewInput(formData: FormData): ParseResult<ReviewInput> {
  const authorName = text(formData, "authorName");
  const reviewText = text(formData, "text");

  if (authorName.length === 0) {
    return { ok: false, error: "Укажите имя автора отзыва." };
  }

  if (tooLong(authorName, REVIEW_AUTHOR_MAX)) {
    return {
      ok: false,
      error: "Имя автора не длиннее " + REVIEW_AUTHOR_MAX + " символов.",
    };
  }

  if (reviewText.length === 0) {
    return { ok: false, error: "Напишите текст отзыва." };
  }

  if (tooLong(reviewText, REVIEW_TEXT_MAX)) {
    return {
      ok: false,
      error: "Отзыв не длиннее " + REVIEW_TEXT_MAX + " символов.",
    };
  }

  return { ok: true, value: { authorName, text: reviewText } };
}

export type LeadInput = {
  name: string;
  phone: string;
  message: string;
  source: string;
};

/** A bot that fills the hidden field is answered but never stored. */
export function isSpamTrapFilled(formData: FormData): boolean {
  return text(formData, SPAM_TRAP_FIELD).length > 0;
}

/** Ten to fifteen digits covers Russian and international numbers. */
export function phoneDigitCount(phone: string): number {
  return phone.replace(/\D/gu, "").length;
}

export function parseLeadInput(
  formData: FormData,
  source = "brigade-page",
): ParseResult<LeadInput> {
  const name = text(formData, "name");
  const phone = text(formData, "phone");
  const message = text(formData, "message");

  if (name.length === 0) {
    return { ok: false, error: "Укажите имя." };
  }

  if (tooLong(name, LEAD_NAME_MAX)) {
    return {
      ok: false,
      error: "Имя не длиннее " + LEAD_NAME_MAX + " символов.",
    };
  }

  if (phone.length === 0) {
    return { ok: false, error: "Укажите телефон." };
  }

  if (tooLong(phone, LEAD_PHONE_MAX)) {
    return {
      ok: false,
      error: "Телефон не длиннее " + LEAD_PHONE_MAX + " символов.",
    };
  }

  const digits = phoneDigitCount(phone);

  if (digits < 10 || digits > 15) {
    return { ok: false, error: "Телефон должен содержать 10–15 цифр." };
  }

  if (tooLong(message, LEAD_MESSAGE_MAX)) {
    return {
      ok: false,
      error: "Сообщение не длиннее " + LEAD_MESSAGE_MAX + " символов.",
    };
  }

  return {
    ok: true,
    value: {
      name,
      phone,
      message,
      source: source.slice(0, LEAD_SOURCE_MAX),
    },
  };
}
