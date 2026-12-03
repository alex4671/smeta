import { z } from "zod";

import type { ParseResult } from "../estimates/inputs";
import {
  resolveDocumentTerms,
  type ResolvedRequisite,
  type ResolvedTerm,
} from "../estimates/terms";
import { computeEstimateDocument } from "../estimates/totals";
import type {
  PdfEstimateSource,
  PdfProfileSource,
} from "../estimates/pdf-view";
import {
  lineAppliesToVariant,
  readBudgetVariant,
  type BudgetVariant,
} from "../estimates/variants";
import {
  ESTIMATE_CONTRACT_CONSENT_TEXT,
  ESTIMATE_CONTRACT_CONSENT_VERSION,
} from "../legal/consent-text";
import {
  CONTRACT_CODE_LENGTH,
  CONTRACT_EMAIL_MAX,
  CONTRACT_NAME_MAX,
  CONTRACT_PHONE_MAX,
  CONTRACT_REASON_MAX,
  readContractSignatureMethod,
  type ContractSignatureMethod,
} from "./contract-status";

/**
 * Contract of work: pure rules, the immutable snapshot and the customer's
 * signature submission.
 *
 * A contract is formed from one estimate revision and never changes after
 * that: the document body, the parties and the terms are copied into the
 * snapshot, and the snapshot's SHA-256 is the fingerprint printed on the PDF.
 * Signing adds evidence beside the snapshot, termination adds a separate
 * status; neither rewrites the document.
 */

export {
  CONTRACT_CODE_LENGTH,
  CONTRACT_EMAIL_MAX,
  CONTRACT_HASH_SHORT_LENGTH,
  CONTRACT_NAME_MAX,
  CONTRACT_PHONE_MAX,
  CONTRACT_REASON_MAX,
  CONTRACT_SIGNATURE_METHODS,
  CONTRACT_STATUSES,
  canSignContract,
  canTerminateContract,
  contractHashShort,
  contractSignatureMethodLabel,
  contractStatusLabel,
  readContractSignatureMethod,
  readContractStatus,
} from "./contract-status";
export type {
  ContractSignatureMethod,
  ContractStatus,
} from "./contract-status";

export const CONTRACT_NUMBER_PREFIX = "ДГ";
const CONTRACT_NUMBER_PATTERN = /^ДГ-(\d{4})-(\d+)$/;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_PATTERN = new RegExp("^\\d{" + CONTRACT_CODE_LENGTH + "}$");

/**
 * The printed number: ДГ-2026-0001. The year is the document's own date, so a
 * backdated contract belongs to that year's sequence.
 */
export function formatContractNumber(sequence: number, date: Date): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error("Contract sequence must be a positive integer.");
  }

  return (
    CONTRACT_NUMBER_PREFIX +
    "-" +
    String(date.getUTCFullYear()).padStart(4, "0") +
    "-" +
    String(sequence).padStart(4, "0")
  );
}

/** The next free sequence for the document year, ignoring free-text numbers. */
export function nextContractSequence(
  numbers: readonly string[],
  date: Date,
): number {
  const year = date.getUTCFullYear();
  let highest = 0;

  for (const number of numbers) {
    const match = CONTRACT_NUMBER_PATTERN.exec(number);

    if (!match || Number(match[1]) !== year) continue;

    highest = Math.max(highest, Number(match[2]));
  }

  return highest + 1;
}

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

/** Digits only, so spaces, brackets and dashes do not change the check. */
export function contractPhoneDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

export function contractCodeFormat(value: string): boolean {
  return CODE_PATTERN.test(value);
}

export type ContractSignatureInput = {
  method: ContractSignatureMethod;
  name: string;
  phone: string;
  email: string | null;
  /** Present only for the OTP method. */
  code: string | null;
  consentText: string;
  consentVersion: string;
};

/**
 * Validate the customer's signature form. The method decides whether an email
 * and a code are required; the consent wording always comes from the shared
 * legal module, never from the browser.
 */
export function parseContractSignature(
  formData: FormData,
  methodValue: unknown,
): ParseResult<ContractSignatureInput> {
  const method = readContractSignatureMethod(methodValue);

  if (!method) {
    return { ok: false, error: "Выберите способ подписания." };
  }

  const name = text(formData, "name");
  const phone = text(formData, "phone");
  const email = text(formData, "email");
  const code = text(formData, "code");
  const consent = formData.get("consent");

  if (name.length === 0) return { ok: false, error: "Укажите имя." };
  if (name.length > CONTRACT_NAME_MAX) {
    return {
      ok: false,
      error: "Имя не длиннее " + CONTRACT_NAME_MAX + " символов.",
    };
  }

  const digits = contractPhoneDigits(phone);

  if (
    phone.length > CONTRACT_PHONE_MAX ||
    digits.length < 10 ||
    digits.length > 15
  ) {
    return {
      ok: false,
      error: "Укажите телефон в формате +7 900 000-00-00.",
    };
  }

  if (
    email.length > CONTRACT_EMAIL_MAX ||
    (email.length > 0 && !EMAIL_PATTERN.test(email))
  ) {
    return { ok: false, error: "Проверьте адрес электронной почты." };
  }

  if (method === "otp" && email.length === 0) {
    return {
      ok: false,
      error: "Укажите email, на который отправлен код.",
    };
  }

  if (method === "otp" && !contractCodeFormat(code)) {
    return {
      ok: false,
      error: "Введите код из " + CONTRACT_CODE_LENGTH + " цифр.",
    };
  }

  if (typeof consent !== "string" || !["yes", "on"].includes(consent)) {
    return {
      ok: false,
      error: "Подтвердите условия договора и согласие на обработку данных.",
    };
  }

  return {
    ok: true,
    value: {
      method,
      name,
      phone,
      email: email.length > 0 ? email : null,
      code: method === "otp" ? code : null,
      consentText: ESTIMATE_CONTRACT_CONSENT_TEXT,
      consentVersion: ESTIMATE_CONTRACT_CONSENT_VERSION,
    },
  };
}

export type ContractEmailInput = {
  email: string;
};

export function contractEmailValid(value: string): boolean {
  const trimmed = value.trim();

  return (
    trimmed.length > 0 &&
    trimmed.length <= CONTRACT_EMAIL_MAX &&
    EMAIL_PATTERN.test(trimmed)
  );
}

/** The address a one-time code is requested for. */
export function parseContractEmail(
  formData: FormData,
): ParseResult<ContractEmailInput> {
  const email = text(formData, "email");

  if (!contractEmailValid(email)) {
    return {
      ok: false,
      error: "Укажите корректный адрес электронной почты.",
    };
  }

  return { ok: true, value: { email } };
}

export type ContractTerminationInput = {
  reason: string;
};

/** Termination always carries a reason; the signature is left untouched. */
export function parseContractTermination(
  formData: FormData,
): ParseResult<ContractTerminationInput> {
  const reason = text(formData, "reason");

  if (reason.length === 0) {
    return { ok: false, error: "Укажите причину расторжения." };
  }

  if (reason.length > CONTRACT_REASON_MAX) {
    return {
      ok: false,
      error: "Причина не длиннее " + CONTRACT_REASON_MAX + " символов.",
    };
  }

  return { ok: true, value: { reason } };
}

export type ContractSnapshotRequisite = {
  field: string;
  label: string;
  value: string;
};

export type ContractSnapshotTerm = {
  field: string;
  label: string;
  text: string;
};

export type ContractSnapshotSection = {
  title: string;
  totalMinor: number;
};

export type ContractSnapshot = {
  schemaVersion: 1;
  capturedAt: string;
  /** The printed number and date are part of the hashed body. */
  number: string;
  documentDate: string;
  subject: string;
  seller: {
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    requisites: ContractSnapshotRequisite[];
    signatureDataUrl: string | null;
    stampDataUrl: string | null;
  };
  buyer: {
    name: string;
    phone: string;
  };
  estimate: {
    title: string;
    number: string | null;
    documentDate: string | null;
    objectName: string | null;
    address: string | null;
    variant: BudgetVariant;
    revisionNumber: number;
  };
  amountMinor: number;
  sections: ContractSnapshotSection[];
  terms: ContractSnapshotTerm[];
};

const requisiteSchema = z.object({
  field: z.string(),
  label: z.string(),
  value: z.string(),
});

const termSchema = z.object({
  field: z.string(),
  label: z.string(),
  text: z.string(),
});

const sectionSchema = z.object({
  title: z.string(),
  totalMinor: z.number().int(),
});

const snapshotSchema: z.ZodType<ContractSnapshot> = z.object({
  schemaVersion: z.literal(1),
  capturedAt: z.string(),
  number: z.string(),
  documentDate: z.string(),
  subject: z.string(),
  seller: z.object({
    name: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    address: z.string().nullable(),
    requisites: z.array(requisiteSchema),
    signatureDataUrl: z.string().nullable(),
    stampDataUrl: z.string().nullable(),
  }),
  buyer: z.object({
    name: z.string(),
    phone: z.string(),
  }),
  estimate: z.object({
    title: z.string(),
    number: z.string().nullable(),
    documentDate: z.string().nullable(),
    objectName: z.string().nullable(),
    address: z.string().nullable(),
    variant: z.enum(["standard", "comfort", "premium"]),
    revisionNumber: z.number().int(),
  }),
  amountMinor: z.number().int(),
  sections: z.array(sectionSchema),
  terms: z.array(termSchema),
});

function optional(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  return trimmed.length === 0 ? null : trimmed;
}

export function buildContractSubject(source: {
  title: string;
  number: string | null;
}): string {
  const title = source.title.trim();
  const number = source.number?.trim();

  return number
    ? `Выполнение работ по смете № ${number} «${title}»`
    : `Выполнение работ по смете «${title}»`;
}

export type ContractSnapshotBuildInput = {
  document: PdfEstimateSource;
  profile: PdfProfileSource | null;
  revisionNumber: number;
  number: string;
  documentDate: Date;
  capturedAt: Date;
};

export type ContractSnapshotBuildResult =
  | { ok: true; snapshot: ContractSnapshot }
  | { ok: false; reason: "missing_seller" | "missing_buyer" };

/**
 * Copy the parties, the scope summary and the terms once. A contract without
 * a named seller or a named buyer with a phone is refused here, because a
 * document with a blank party cannot be signed meaningfully.
 */
export function buildContractSnapshot(
  input: ContractSnapshotBuildInput,
): ContractSnapshotBuildResult {
  const { document, profile } = input;
  const resolved = resolveDocumentTerms(document, profile);
  const legalName =
    resolved.requisites.find((item) => item.field === "legalName")?.value ??
    null;
  const sellerName = optional(profile?.displayName) ?? legalName;

  if (!sellerName) return { ok: false, reason: "missing_seller" };

  const buyerName = optional(document.clientName);
  const buyerPhone = optional(document.clientPhone);

  if (!buyerName || !buyerPhone) return { ok: false, reason: "missing_buyer" };

  const activeVariant = readBudgetVariant(document.activeVariant);
  const visibleSections = document.sections
    .map((section) => ({
      title: section.title,
      items: section.items.filter(
        (item) =>
          item.clientVisible !== false &&
          lineAppliesToVariant(item, activeVariant),
      ),
    }))
    .filter((section) => section.items.length > 0);
  const totals = computeEstimateDocument(
    visibleSections.map((section) => ({
      items: section.items.map((item) => ({
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
      })),
    })),
    document.adjustment,
  );

  return {
    ok: true,
    snapshot: {
      schemaVersion: 1,
      capturedAt: input.capturedAt.toISOString(),
      number: input.number,
      documentDate: input.documentDate.toISOString(),
      subject: buildContractSubject({
        title: document.title,
        number: document.number,
      }),
      seller: {
        name: sellerName,
        phone: optional(profile?.phone),
        email: optional(profile?.email),
        address: optional(profile?.address),
        requisites: resolved.requisites.map((item: ResolvedRequisite) => ({
          field: item.field,
          label: item.label,
          value: item.value,
        })),
        signatureDataUrl: resolved.signatureDataUrl,
        stampDataUrl: resolved.stampDataUrl,
      },
      buyer: { name: buyerName, phone: buyerPhone },
      estimate: {
        title: document.title,
        number: optional(document.number),
        documentDate: document.documentDate
          ? document.documentDate.toISOString()
          : null,
        objectName: optional(document.objectName),
        address: optional(document.address),
        variant: activeVariant,
        revisionNumber: input.revisionNumber,
      },
      amountMinor: totals.totalMinor,
      sections: visibleSections.map((section, index) => ({
        title: section.title,
        totalMinor: totals.sections[index]?.totalMinor ?? 0,
      })),
      terms: resolved.terms.map((item: ResolvedTerm) => ({
        field: item.field,
        label: item.label,
        text: item.text,
      })),
    },
  };
}

/** Decode a stored snapshot; null means corrupt or from an unknown version. */
export function parseContractSnapshot(
  value: string | unknown,
): ContractSnapshot | null {
  let raw = value;

  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }

  const parsed = snapshotSchema.safeParse(raw);

  return parsed.success ? parsed.data : null;
}

export type ContractPdfFilenameSource = {
  number: string;
  documentDate: Date;
};

const FORBIDDEN_FILENAME_CHARS = /[\\/:*?"<>|]/g;

function filenamePart(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\s+/g, "-")
    .replace(FORBIDDEN_FILENAME_CHARS, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function isoDate(value: Date): string {
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");

  return `${value.getUTCFullYear()}-${month}-${day}`;
}

/** "Договор-ДГ-2026-0001-2026-12-03.pdf". */
export function contractPdfFilename(source: ContractPdfFilenameSource): string {
  return (
    ["Договор", filenamePart(source.number), isoDate(source.documentDate)]
      .filter((part) => part.length > 0)
      .join("-") + ".pdf"
  );
}

/** The one-line basis printed under the title. */
export function contractBasisLabel(snapshot: ContractSnapshot): string {
  const parts = [
    "Смета «" + snapshot.estimate.title + "»",
    snapshot.estimate.number ? "№ " + snapshot.estimate.number : null,
    snapshot.estimate.documentDate
      ? "от " + formatIsoDate(snapshot.estimate.documentDate)
      : null,
    "версия № " + snapshot.estimate.revisionNumber,
  ].filter((part): part is string => part !== null);

  return parts.join(" · ");
}

function formatIsoDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return value;

  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");

  return `${day}.${month}.${date.getUTCFullYear()}`;
}
