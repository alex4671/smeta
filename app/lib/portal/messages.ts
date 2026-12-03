import {
  ESTIMATE_APPROVAL_CONSENT_TEXT,
  ESTIMATE_APPROVAL_CONSENT_VERSION,
} from "../legal/consent-text";

/**
 * The client portal's messages, pure: who may write, what the server stores,
 * and the labels both sides read. No database and no session live here, so the
 * public action and the editor reply share one set of limits.
 *
 * A customer message is personal data, so it carries the same explicit consent
 * as an approval. The owner reply does not ask again.
 */

export const PORTAL_MESSAGE_BODY_MAX = 2000;
export const PORTAL_MESSAGE_NAME_MAX = 100;
export const PORTAL_MESSAGE_PAGE_SIZE = 100;

export const PORTAL_MESSAGE_AUTHORS = ["customer", "owner"] as const;

export type PortalMessageAuthor = (typeof PORTAL_MESSAGE_AUTHORS)[number];

/** Unknown or legacy values read as a customer message, never as the owner. */
export function readPortalMessageAuthor(value: unknown): PortalMessageAuthor {
  return value === "owner" ? "owner" : "customer";
}

export function portalMessageAuthorLabel(author: PortalMessageAuthor): string {
  return author === "owner" ? "Исполнитель" : "Заказчик";
}

const REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

/** A form id is a dedupe key, not a credential; anything else is dropped. */
export function readPortalRequestId(
  formData: FormData,
  name = "requestId",
): string | null {
  const value = text(formData, name);

  return REQUEST_ID_PATTERN.test(value) ? value.toLowerCase() : null;
}

export type PortalMessageSubmission = {
  name: string;
  body: string;
  requestId: string | null;
  consentText: string;
  consentVersion: string;
};

export type PortalMessageSubmissionResult =
  | { ok: true; value: PortalMessageSubmission }
  | { ok: false; error: string };

/**
 * Validate one customer message. The consent wording and version come from
 * the shared legal module, and an unchecked box is a refusal.
 */
export function parsePortalMessageSubmission(
  formData: FormData,
): PortalMessageSubmissionResult {
  const name = text(formData, "name");
  const body = text(formData, "body");
  const consent = formData.get("consent");

  if (name.length === 0) return { ok: false, error: "Укажите имя." };
  if (name.length > PORTAL_MESSAGE_NAME_MAX) {
    return {
      ok: false,
      error: `Имя не длиннее ${PORTAL_MESSAGE_NAME_MAX} символов.`,
    };
  }

  if (body.length === 0) return { ok: false, error: "Напишите сообщение." };
  if (body.length > PORTAL_MESSAGE_BODY_MAX) {
    return {
      ok: false,
      error: `Сообщение не длиннее ${PORTAL_MESSAGE_BODY_MAX} символов.`,
    };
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
      name,
      body,
      requestId: readPortalRequestId(formData),
      consentText: ESTIMATE_APPROVAL_CONSENT_TEXT,
      consentVersion: ESTIMATE_APPROVAL_CONSENT_VERSION,
    },
  };
}

export type OwnerPortalReply = {
  body: string;
  requestId: string | null;
};

export type OwnerPortalReplyResult =
  | { ok: true; value: OwnerPortalReply }
  | { ok: false; error: string };

/** Validate the owner's reply; the authenticated form is not asked for consent. */
export function parseOwnerPortalReply(
  formData: FormData,
): OwnerPortalReplyResult {
  const body = text(formData, "body");

  if (body.length === 0) return { ok: false, error: "Напишите ответ." };
  if (body.length > PORTAL_MESSAGE_BODY_MAX) {
    return {
      ok: false,
      error: `Сообщение не длиннее ${PORTAL_MESSAGE_BODY_MAX} символов.`,
    };
  }

  return {
    ok: true,
    value: { body, requestId: readPortalRequestId(formData) },
  };
}
