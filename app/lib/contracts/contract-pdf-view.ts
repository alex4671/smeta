/**
 * The contract PDF view model: formatted labels only, no React and no PDF
 * library, so the layout can be tested as plain data. Every value comes from
 * the immutable snapshot or from the signature evidence columns; the view
 * never re-reads the live estimate or the current profile.
 */
import { formatRuDate } from "../utils/dates";
import { formatRub } from "../utils/money";
import { budgetVariantLabel } from "../estimates/variants";
import type { PdfAccess, PdfBrand } from "../estimates/pdf-view";
import {
  contractBasisLabel,
  contractSignatureMethodLabel,
  contractStatusLabel,
  parseContractSnapshot,
  type ContractSignatureMethod,
} from "./contract";

export type ContractPdfShare = {
  url: string;
  qrDataUrl: string;
};

export type ContractPdfRequisite = {
  field: string;
  label: string;
  value: string;
};

export type ContractPdfSection = {
  title: string;
  totalLabel: string;
};

export type ContractPdfTerm = {
  field: string;
  label: string;
  text: string;
};

export type ContractPdfSignature = {
  name: string;
  phone: string;
  email: string | null;
  methodLabel: string;
  signedAtLabel: string;
  ipAddress: string | null;
  userAgent: string | null;
  consentVersion: string;
  documentHash: string;
  signatureHash: string | null;
};

export type ContractPdfTermination = {
  terminatedAtLabel: string;
  reason: string;
};

/** The row fields the view reads; the route passes the stored row as-is. */
export type ContractPdfSource = {
  number: string;
  documentDate: Date;
  status: string;
  contentHash: string;
  snapshot: string;
  signerName: string | null;
  signerPhone: string | null;
  signerEmail: string | null;
  signatureMethod: string | null;
  signedAt: Date | null;
  signatureIp: string | null;
  signatureUserAgent: string | null;
  consentVersion: string | null;
  signatureHash: string | null;
  terminatedAt: Date | null;
  terminationReason: string | null;
};

export type ContractPdfView = {
  number: string;
  documentDateLabel: string;
  status: string;
  statusLabel: string;
  subject: string;
  basisLabel: string;
  seller: {
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    requisites: ContractPdfRequisite[];
    signature: string | null;
    stamp: string | null;
  };
  buyer: {
    name: string;
    phone: string;
  };
  estimate: {
    title: string;
    number: string | null;
    objectName: string | null;
    address: string | null;
    variantLabel: string;
    revisionNumber: number;
  };
  amountLabel: string;
  sections: ContractPdfSection[];
  terms: ContractPdfTerm[];
  contentHash: string;
  signature: ContractPdfSignature | null;
  termination: ContractPdfTermination | null;
  /** The public page and its QR, or null when the link was revoked. */
  share: ContractPdfShare | null;
  /** The white-label name, logo and accent, or null on the default brand. */
  brand: PdfBrand | null;
  watermark: boolean;
};

function optional(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  return trimmed.length === 0 ? null : trimmed;
}

function dateTimeLabel(value: Date): string {
  const hours = String(value.getUTCHours()).padStart(2, "0");
  const minutes = String(value.getUTCMinutes()).padStart(2, "0");

  return formatRuDate(value) + ", " + hours + ":" + minutes + " UTC";
}

function signatureOf(source: ContractPdfSource): ContractPdfSignature | null {
  const name = optional(source.signerName);
  const phone = optional(source.signerPhone);
  const signedAt = source.signedAt;

  if (!name || !phone || !signedAt) return null;

  const method: ContractSignatureMethod | null =
    source.signatureMethod === "otp" || source.signatureMethod === "click"
      ? source.signatureMethod
      : null;

  return {
    name,
    phone,
    email: optional(source.signerEmail),
    methodLabel: contractSignatureMethodLabel(method),
    signedAtLabel: dateTimeLabel(signedAt),
    ipAddress: optional(source.signatureIp),
    userAgent: optional(source.signatureUserAgent),
    consentVersion: optional(source.consentVersion) ?? "—",
    documentHash: source.contentHash,
    signatureHash: optional(source.signatureHash),
  };
}

function terminationOf(
  source: ContractPdfSource,
): ContractPdfTermination | null {
  if (!source.terminatedAt) return null;

  return {
    terminatedAtLabel: dateTimeLabel(source.terminatedAt),
    reason: optional(source.terminationReason) ?? "Причина не указана",
  };
}

export function buildContractPdfView(
  source: ContractPdfSource,
  share: ContractPdfShare | null,
  access: PdfAccess = { pro: true },
  brand: PdfBrand | null = null,
): ContractPdfView | null {
  const snapshot = parseContractSnapshot(source.snapshot);

  if (!snapshot) return null;

  return {
    number: source.number,
    documentDateLabel: formatRuDate(source.documentDate),
    status: source.status,
    statusLabel: contractStatusLabel(source.status),
    subject: snapshot.subject,
    basisLabel: contractBasisLabel(snapshot),
    seller: {
      name: snapshot.seller.name,
      phone: optional(snapshot.seller.phone),
      email: optional(snapshot.seller.email),
      address: optional(snapshot.seller.address),
      requisites: snapshot.seller.requisites.map((item) => ({
        field: item.field,
        label: item.label,
        value: item.value,
      })),
      signature: optional(snapshot.seller.signatureDataUrl),
      stamp: optional(snapshot.seller.stampDataUrl),
    },
    buyer: {
      name: snapshot.buyer.name,
      phone: snapshot.buyer.phone,
    },
    estimate: {
      title: snapshot.estimate.title,
      number: optional(snapshot.estimate.number),
      objectName: optional(snapshot.estimate.objectName),
      address: optional(snapshot.estimate.address),
      variantLabel: budgetVariantLabel(snapshot.estimate.variant),
      revisionNumber: snapshot.estimate.revisionNumber,
    },
    amountLabel: formatRub(snapshot.amountMinor),
    sections: snapshot.sections.map((section) => ({
      title: section.title,
      totalLabel: formatRub(section.totalMinor),
    })),
    terms: snapshot.terms.map((term) => ({
      field: term.field,
      label: term.label,
      text: term.text,
    })),
    contentHash: source.contentHash,
    signature: signatureOf(source),
    termination: terminationOf(source),
    share,
    brand,
    watermark: access.watermark ?? !access.pro,
  };
}
