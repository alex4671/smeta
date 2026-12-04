/**
 * Invoice domain: numbering, status, purpose and the immutable snapshot the
 * PDF renders.
 *
 * An invoice is issued from one estimate and, optionally, one saved revision.
 * The amount is copied once from that document's total, so a later edit of the
 * estimate never rewrites an already issued invoice. The snapshot keeps the
 * seller requisites and the buyer exactly as they were at issue time.
 */
import { z } from "zod";

import { DEFAULT_LOCALE, type Locale } from "../i18n/locale";
import { t } from "../i18n/messages";
import { parseDateInput, type ParseResult } from "../estimates/inputs";
import type {
  PdfEstimateSource,
  PdfProfileSource,
} from "../estimates/pdf-view";
import { resolveDocumentTerms } from "../estimates/terms";
import { readBudgetVariant, type BudgetVariant } from "../estimates/variants";

export const INVOICE_STATUSES = ["issued", "paid", "canceled"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_PURPOSE_MAX = 500;
export const INVOICE_NUMBER_PREFIX = "СЧ";
const INVOICE_NUMBER_PATTERN = /^СЧ-(\d{4})-(\d+)$/;

export function readInvoiceStatus(value: unknown): InvoiceStatus | null {
  return typeof value === "string" &&
    (INVOICE_STATUSES as readonly string[]).includes(value)
    ? (value as InvoiceStatus)
    : null;
}

export function invoiceStatusLabel(status: string): string {
  switch (status) {
    case "paid":
      return "Оплачен";
    case "canceled":
      return "Отменён";
    case "issued":
    default:
      return "Выставлен";
  }
}

/**
 * The printed number: СЧ-2026-0001. The year is the invoice's own document
 * date, so a backdated invoice belongs to that year's sequence.
 */
export function formatInvoiceNumber(sequence: number, date: Date): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error("Invoice sequence must be a positive integer.");
  }

  return (
    INVOICE_NUMBER_PREFIX +
    "-" +
    String(date.getUTCFullYear()).padStart(4, "0") +
    "-" +
    String(sequence).padStart(4, "0")
  );
}

/**
 * The next free sequence for the document year. Only numbers this module
 * formats are considered; a legacy free-text number is ignored rather than
 * guessed at. Numbers are unique per owner, not per estimate.
 */
export function nextInvoiceSequence(
  numbers: readonly string[],
  date: Date,
): number {
  const year = date.getUTCFullYear();
  let highest = 0;

  for (const number of numbers) {
    const match = INVOICE_NUMBER_PATTERN.exec(number);

    if (!match || Number(match[1]) !== year) continue;

    highest = Math.max(highest, Number(match[2]));
  }

  return highest + 1;
}

export type InvoiceSourceHeading = {
  title: string;
  number: string | null;
};

export function buildDefaultInvoicePurpose(
  source: InvoiceSourceHeading,
): string {
  const title = source.title.trim();
  const number = source.number?.trim();

  return number
    ? `Оплата по смете № ${number} «${title}»`
    : `Оплата по смете «${title}»`;
}

export type InvoiceIssueInput = {
  /** Null means the live estimate; otherwise one immutable revision. */
  revisionId: string | null;
  /** Null means today on the server. */
  documentDate: Date | null;
  /** Null means the default built from the estimate heading. */
  purpose: string | null;
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

export function parseInvoiceIssueInput(
  formData: FormData,
): ParseResult<InvoiceIssueInput> {
  const revisionId = text(formData, "revisionId");
  const purpose = text(formData, "purpose");

  if (purpose.length > INVOICE_PURPOSE_MAX) {
    return {
      ok: false,
      error: `Назначение платежа не длиннее ${INVOICE_PURPOSE_MAX} символов.`,
    };
  }

  const documentDate = parseDateInput(text(formData, "documentDate"));

  if (!documentDate.ok) return documentDate;

  return {
    ok: true,
    value: {
      revisionId: revisionId.length > 0 ? revisionId : null,
      documentDate: documentDate.value,
      purpose: purpose.length > 0 ? purpose : null,
    },
  };
}

export type InvoiceSnapshotRequisite = {
  field: string;
  label: string;
  value: string;
};

export type InvoiceSnapshot = {
  schemaVersion: 1;
  seller: {
    name: string | null;
    /** The contractor's own address; absent on snapshots from before it was kept. */
    address?: string | null;
    requisites: InvoiceSnapshotRequisite[];
  };
  buyer: {
    name: string | null;
    phone: string | null;
  };
  basis: {
    title: string;
    number: string | null;
    /** ISO timestamp of the estimate document date, or null. */
    documentDate: string | null;
    variant: BudgetVariant;
    revisionNumber: number | null;
  };
  objectName: string | null;
  address: string | null;
};

const requisiteSchema = z.object({
  field: z.string(),
  label: z.string(),
  value: z.string(),
});

const snapshotSchema: z.ZodType<InvoiceSnapshot> = z.object({
  schemaVersion: z.literal(1),
  seller: z.object({
    name: z.string().nullable(),
    // Added after the first invoices were issued; an old snapshot is still valid.
    address: z.string().nullable().optional(),
    requisites: z.array(requisiteSchema),
  }),
  buyer: z.object({
    name: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  basis: z.object({
    title: z.string(),
    number: z.string().nullable(),
    documentDate: z.string().nullable(),
    variant: z.enum(["standard", "comfort", "premium"]),
    revisionNumber: z.number().int().nullable(),
  }),
  objectName: z.string().nullable(),
  address: z.string().nullable(),
});

function optional(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Copy the seller requisites and buyer text at issue time. The live document
 * and a revision use the same input shape, so both produce the same snapshot;
 * only the revision number differs.
 */
export function buildInvoiceSnapshot(
  document: PdfEstimateSource,
  profile: PdfProfileSource | null,
  revisionNumber: number | null,
): InvoiceSnapshot {
  const resolved = resolveDocumentTerms(document, profile);
  const legalName =
    resolved.requisites.find((item) => item.field === "legalName")?.value ??
    null;

  return {
    schemaVersion: 1,
    seller: {
      name: optional(profile?.displayName) ?? legalName,
      address: optional(profile?.address),
      requisites: resolved.requisites.map((item) => ({
        field: item.field,
        label: item.label,
        value: item.value,
      })),
    },
    buyer: {
      name: optional(document.clientName),
      phone: optional(document.clientPhone),
    },
    basis: {
      title: document.title,
      number: optional(document.number),
      documentDate: document.documentDate
        ? document.documentDate.toISOString()
        : null,
      variant: readBudgetVariant(document.activeVariant),
      revisionNumber,
    },
    objectName: optional(document.objectName),
    address: optional(document.address),
  };
}

/** Decode a stored snapshot; null means corrupt or from an unknown version. */
export function parseInvoiceSnapshot(
  value: string | unknown,
): InvoiceSnapshot | null {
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

export type InvoiceFilenameSource = {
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

/** "Счёт-СЧ-2026-0001-2026-12-03.pdf", with the word in the chosen language. */
export function invoicePdfFilename(
  source: InvoiceFilenameSource,
  locale: Locale = DEFAULT_LOCALE,
): string {
  return (
    [
      t(locale, "pdf.filenameInvoice"),
      filenamePart(source.number),
      isoDate(source.documentDate),
    ]
      .filter((part) => part.length > 0)
      .join("-") + ".pdf"
  );
}
