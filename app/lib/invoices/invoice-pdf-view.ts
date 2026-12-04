/**
 * The invoice PDF view model: formatted labels only, no React and no PDF
 * library, so the layout can be tested as plain data.
 */
import {
  localizedBudgetVariant,
  localizedInvoiceStatus,
  localizedRequisiteFields,
} from "../i18n/domain";
import { DEFAULT_LOCALE, type Locale } from "../i18n/locale";
import { formatRuDate } from "../utils/dates";
import { formatRub } from "../utils/money";
import type { PdfAccess, PdfBrand } from "../estimates/pdf-view";
import { parseInvoiceSnapshot } from "./invoice";

export type InvoicePdfShare = {
  url: string;
  qrDataUrl: string;
};

export type InvoicePdfSource = {
  number: string;
  documentDate: Date;
  amountMinor: number;
  purpose: string;
  status: string;
  /** The stored InvoiceSnapshot JSON. */
  snapshot: string;
};

export type InvoicePdfRequisite = {
  field: string;
  label: string;
  value: string;
};

export type InvoicePdfView = {
  /** The customer's language; every fixed label below is already localized. */
  locale: Locale;
  number: string;
  documentDateLabel: string;
  amountLabel: string;
  purpose: string;
  statusLabel: string;
  canceled: boolean;
  seller: {
    name: string | null;
    address: string | null;
    requisites: InvoicePdfRequisite[];
  };
  buyer: {
    name: string | null;
    phone: string | null;
  };
  basis: {
    title: string;
    number: string | null;
    documentDateLabel: string | null;
    variantLabel: string;
    revisionNumber: number | null;
  };
  objectName: string | null;
  address: string | null;
  /** The public estimate page and its QR, or null when the link was revoked. */
  share: InvoicePdfShare | null;
  watermark: boolean;
  /** The white-label accent and logo, or null for the default document. */
  brand: PdfBrand | null;
};

function optional(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  return trimmed.length === 0 ? null : trimmed;
}

function isoDateLabel(value: string | null): string | null {
  if (!value) return null;

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : formatRuDate(date);
}

export function buildInvoicePdfView(
  source: InvoicePdfSource,
  share: InvoicePdfShare | null,
  access: PdfAccess = { pro: true },
  locale: Locale = DEFAULT_LOCALE,
  brand: PdfBrand | null = null,
): InvoicePdfView | null {
  const snapshot = parseInvoiceSnapshot(source.snapshot);

  if (!snapshot) return null;

  return {
    locale,
    number: source.number,
    documentDateLabel: formatRuDate(source.documentDate),
    amountLabel: formatRub(source.amountMinor),
    purpose: source.purpose,
    statusLabel: localizedInvoiceStatus(locale, source.status),
    canceled: source.status === "canceled",
    seller: {
      name: optional(snapshot.seller.name),
      address: optional(snapshot.seller.address),
      requisites: localizedRequisiteFields(
        locale,
        snapshot.seller.requisites,
      ).map((item, index) => ({
        field: item.field,
        label: item.label,
        value: snapshot.seller.requisites[index]?.value ?? "",
      })),
    },
    buyer: {
      name: optional(snapshot.buyer.name),
      phone: optional(snapshot.buyer.phone),
    },
    basis: {
      title: snapshot.basis.title,
      number: optional(snapshot.basis.number),
      documentDateLabel: isoDateLabel(snapshot.basis.documentDate),
      variantLabel: localizedBudgetVariant(locale, snapshot.basis.variant),
      revisionNumber: snapshot.basis.revisionNumber,
    },
    objectName: optional(snapshot.objectName),
    address: optional(snapshot.address),
    share,
    watermark: access.watermark ?? !access.pro,
    brand,
  };
}
