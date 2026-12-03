import {
  ESTIMATE_APPROVAL_CONSENT_TEXT,
  ESTIMATE_APPROVAL_CONSENT_VERSION,
} from "../legal/consent-text";

/**
 * Approval evidence, pure: what the customer can submit, what the server is
 * willing to store, and the labels the owner sees. Nothing here reads the
 * database or a session, so the validation rules can be tested on their own.
 *
 * Only the three public intents exist. The evidence kind is derived on the
 * server from the intent; a browser cannot post an "approved" row for a
 * question or supply its own consent version.
 */

export const ESTIMATE_APPROVAL_KINDS = [
  "approved",
  "rejected",
  "question",
] as const;

export type EstimateApprovalKind = (typeof ESTIMATE_APPROVAL_KINDS)[number];

export const APPROVAL_NAME_MAX = 100;
export const APPROVAL_PHONE_MAX = 32;
export const APPROVAL_EMAIL_MAX = 254;
export const APPROVAL_COMMENT_MAX = 2000;

const INTENT_KIND: Record<string, EstimateApprovalKind> = {
  approve: "approved",
  reject: "rejected",
  question: "question",
};

const KIND_LABEL: Record<EstimateApprovalKind, string> = {
  approved: "Согласовано",
  rejected: "Отклонено",
  question: "Вопрос",
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function approvalKindLabel(kind: EstimateApprovalKind): string {
  return KIND_LABEL[kind];
}

export function approvalKindFromIntent(
  intent: unknown,
): EstimateApprovalKind | null {
  return typeof intent === "string" ? (INTENT_KIND[intent] ?? null) : null;
}

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

/** Digits only, so spaces, brackets and dashes do not change the check. */
export function approvalPhoneDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

export type ApprovalSubmission = {
  kind: EstimateApprovalKind;
  name: string;
  phone: string;
  email: string | null;
  comment: string;
  consentText: string;
  consentVersion: string;
};

export type ApprovalSubmissionResult =
  | { ok: true; value: ApprovalSubmission }
  | { ok: false; error: string };

/**
 * Validate one public submission. The consent text and version come from the
 * shared legal module, and the checkbox must be explicitly checked: an absent
 * field, "no" and "false" are all a refusal.
 */
export function parseApprovalSubmission(
  intent: unknown,
  formData: FormData,
): ApprovalSubmissionResult {
  const kind = approvalKindFromIntent(intent);

  if (!kind) return { ok: false, error: "Неизвестное действие." };

  const name = text(formData, "name");
  const phone = text(formData, "phone");
  const email = text(formData, "email");
  const comment = text(formData, "comment");
  const consent = formData.get("consent");

  if (name.length === 0) return { ok: false, error: "Укажите имя." };
  if (name.length > APPROVAL_NAME_MAX) {
    return {
      ok: false,
      error: `Имя не длиннее ${APPROVAL_NAME_MAX} символов.`,
    };
  }

  const digits = approvalPhoneDigits(phone);

  if (
    phone.length > APPROVAL_PHONE_MAX ||
    digits.length < 10 ||
    digits.length > 15
  ) {
    return {
      ok: false,
      error: "Укажите телефон в формате +7 900 000-00-00.",
    };
  }

  if (
    email.length > APPROVAL_EMAIL_MAX ||
    (email.length > 0 && !EMAIL_PATTERN.test(email))
  ) {
    return { ok: false, error: "Проверьте адрес электронной почты." };
  }

  if (comment.length > APPROVAL_COMMENT_MAX) {
    return {
      ok: false,
      error: `Комментарий не длиннее ${APPROVAL_COMMENT_MAX} символов.`,
    };
  }

  if (kind === "rejected" && comment.length === 0) {
    return { ok: false, error: "Укажите причину отклонения." };
  }

  if (kind === "question" && comment.length === 0) {
    return { ok: false, error: "Напишите вопрос." };
  }

  if (typeof consent !== "string" || !["yes", "on"].includes(consent)) {
    return {
      ok: false,
      error: "Подтвердите согласие на обработку персональных данных.",
    };
  }

  return {
    ok: true,
    value: {
      kind,
      name,
      phone,
      email: email.length > 0 ? email : null,
      comment,
      consentText: ESTIMATE_APPROVAL_CONSENT_TEXT,
      consentVersion: ESTIMATE_APPROVAL_CONSENT_VERSION,
    },
  };
}
