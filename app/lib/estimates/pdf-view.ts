/**
 * The PDF view model: one plain object built from an estimate and the
 * contractor profile. It contains no React and imports no PDF library, so the
 * layout rules can be unit-tested and the renderer stays the only module that
 * knows about @react-pdf/renderer.
 *
 * Every amount is formatted here, with the shared money helper, so the
 * renderer never re-derives a total and cannot disagree with the editor.
 */
import { localizedRequisiteFields, localizedTermLabel } from "../i18n/domain";
import { DEFAULT_LOCALE, type Locale } from "../i18n/locale";
import { t } from "../i18n/messages";
import { formatRuDate } from "../utils/dates";
import { formatRub } from "../utils/money";
import { formatPercentBp } from "../utils/percent";
import { formatQuantityMilli } from "../utils/quantity";
import {
  resolveDocumentTerms,
  type DocumentTermsOverrides,
  type ResolvedRequisite,
  type ResolvedTerm,
} from "./terms";
import { computeEstimateDocument, type EstimateAdjustment } from "./totals";
import {
  lineAppliesToVariant,
  readBudgetVariant,
  type BudgetVariant,
} from "./variants";

export type PdfEstimateSource = DocumentTermsOverrides & {
  title: string;
  number: string | null;
  documentDate: Date | null;
  validUntil: Date | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
  createdAt: Date;
  adjustment: EstimateAdjustment;
  /** The offer the customer is looking at; absent reads as standard. */
  activeVariant?: BudgetVariant | string | null;
  sections: ReadonlyArray<{
    title: string;
    items: ReadonlyArray<{
      name: string;
      unit: string;
      quantityMilli: number;
      unitPriceMinor: number;
      /** Absent on a legacy line, which is a visible work. */
      kind?: string;
      clientVisible?: boolean;
      /** Never read by this model: the client document has no cost. */
      costPriceMinor?: number;
      /** standard | comfort | premium for a material or free line. */
      variantGroup?: BudgetVariant | string | null;
    }>;
  }>;
};

type PdfSectionSource = PdfEstimateSource["sections"][number];

/**
 * What the customer may see. A hidden line is removed before any total is
 * computed, so the client subtotal never silently includes a line the page
 * does not show. Cost and margin are not part of this model at all.
 */
function visibleSections(
  sections: PdfEstimateSource["sections"],
  activeVariant: BudgetVariant,
): PdfSectionSource[] {
  return sections
    .map((section) => ({
      title: section.title,
      items: section.items.filter(
        (item) =>
          item.clientVisible !== false &&
          lineAppliesToVariant(
            {
              kind: item.kind,
              variantGroup: item.variantGroup,
            },
            activeVariant,
          ),
      ),
      hadItems: section.items.length > 0,
    }))
    .filter((section) => section.items.length > 0 || !section.hadItems)
    .map((section) => ({ title: section.title, items: section.items }));
}

/**
 * The owner's document capabilities, decided on the server from Entitlements
 * before this pure builder runs. A document without the attribution feature
 * is clean; one without the logo feature never carries the contractor logo.
 *
 * `pro` is the historic shorthand kept for direct callers and fixtures: when
 * the explicit flags are absent they follow it. Every route passes all three
 * through `pdfAccessFromEntitlements`.
 */
export type PdfAccess = {
  pro: boolean;
  /** True shows the service attribution; omitted follows `!pro`. */
  watermark?: boolean;
  /** True allows the contractor logo; omitted follows `pro`. */
  contractorLogo?: boolean;
};

export const SERVICE_ATTRIBUTION = "Сделано в Смете";

export type PdfProfileSource = DocumentTermsOverrides & {
  displayName: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  logoDataUrl: string | null;
  signatureDataUrl?: string | null;
  stampDataUrl?: string | null;
  /** A validated hex colour from the white-label brand, or null. */
  accentColor?: string | null;
};

/**
 * The brand assets an invoice or act layout may print. The estimate PDF
 * receives the same values folded into its profile, because the contractor
 * header already has a name and a logo slot.
 */
export type PdfBrand = {
  accentColor: string | null;
  logo: string | null;
  name: string | null;
};

/** The server-generated QR and the address it encodes. */
export type EstimatePdfShare = {
  url: string;
  qrDataUrl: string;
};

export type EstimatePdfItem = {
  /** "1.2": the section number and the line number inside it. */
  number: string;
  name: string;
  unit: string;
  quantityLabel: string;
  unitPriceLabel: string;
  totalLabel: string;
};

export type EstimatePdfSection = {
  number: number;
  title: string;
  totalLabel: string;
  items: EstimatePdfItem[];
};

export type EstimatePdfAdjustment = {
  kind: "discount" | "markup";
  label: string;
  amountLabel: string;
};

export type EstimatePdfContractor = {
  name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  logo: string | null;
};

export type EstimatePdfView = {
  /** The customer's language; every fixed label below is already localized. */
  locale: Locale;
  title: string;
  number: string | null;
  documentDateLabel: string | null;
  validUntilLabel: string | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
  sections: EstimatePdfSection[];
  hasSections: boolean;
  subtotalLabel: string;
  adjustment: EstimatePdfAdjustment | null;
  totalLabel: string;
  contractor: EstimatePdfContractor;
  hasContractor: boolean;
  /** A discreet footer line for a free document, not a page overlay. */
  watermark: boolean;
  /** "Согласовано 03.12.2026" for the version the customer approved. */
  approvalLabel: string | null;
  /** The second page: terms, requisites and the sign-off. */
  terms: ResolvedTerm[];
  requisites: ResolvedRequisite[];
  hasTerms: boolean;
  hasRequisites: boolean;
  signature: string | null;
  stamp: string | null;
  hasSignature: boolean;
  hasStamp: boolean;
  /** The public page and its QR, or null when no active link exists. */
  share: EstimatePdfShare | null;
  /** A white-label accent for the header, or null for the default layout. */
  accentColor: string | null;
};

export type EstimatePdfApproval = {
  approvedAt: Date;
};

function optional(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  return trimmed.length === 0 ? null : trimmed;
}

function adjustmentLabel(
  adjustment: EstimateAdjustment,
  locale: Locale,
): string | null {
  if (adjustment.kind === "none") return null;

  const percent = formatPercentBp(adjustment.basisPoints);

  return t(
    locale,
    adjustment.kind === "discount" ? "pdf.discount" : "pdf.markup",
    {
      percent,
    },
  );
}

export function buildEstimatePdfView(
  estimate: PdfEstimateSource,
  profile: PdfProfileSource | null,
  access: PdfAccess = { pro: true },
  approval: EstimatePdfApproval | null = null,
  share: EstimatePdfShare | null = null,
  locale: Locale = DEFAULT_LOCALE,
): EstimatePdfView {
  const activeVariant = readBudgetVariant(estimate.activeVariant);
  const sections = visibleSections(estimate.sections, activeVariant);
  const totals = computeEstimateDocument(
    sections.map((section) => ({
      items: section.items.map((item) => ({
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
      })),
    })),
    estimate.adjustment,
  );

  const contractor: EstimatePdfContractor = {
    name: optional(profile?.displayName),
    phone: optional(profile?.phone),
    email: optional(profile?.email),
    address: optional(profile?.address),
    logo:
      (access.contractorLogo ?? access.pro)
        ? optional(profile?.logoDataUrl)
        : null,
  };

  const adjustment =
    estimate.adjustment.kind === "none"
      ? null
      : {
          kind: estimate.adjustment.kind,
          label: adjustmentLabel(estimate.adjustment, locale)!,
          amountLabel: formatRub(totals.adjustmentMinor),
        };

  const documentTerms = resolveDocumentTerms(estimate, profile);

  return {
    locale,
    title: estimate.title,
    number: optional(estimate.number),
    documentDateLabel: estimate.documentDate
      ? formatRuDate(estimate.documentDate)
      : null,
    validUntilLabel: estimate.validUntil
      ? formatRuDate(estimate.validUntil)
      : null,
    clientName: optional(estimate.clientName),
    clientPhone: optional(estimate.clientPhone),
    objectName: optional(estimate.objectName),
    address: optional(estimate.address),
    note: optional(estimate.note),
    ...buildSections(sections, totals.sections),
    hasSections: sections.length > 0,
    subtotalLabel: formatRub(totals.subtotalMinor),
    adjustment,
    totalLabel: formatRub(totals.totalMinor),
    contractor,
    hasContractor: Object.values(contractor).some((value) => value !== null),
    watermark: access.watermark ?? !access.pro,
    approvalLabel: approval
      ? t(locale, "pdf.approved", { date: formatRuDate(approval.approvedAt) })
      : null,
    terms: documentTerms.terms.map((term) => ({
      ...term,
      label: localizedTermLabel(locale, term.field),
    })),
    requisites: localizedRequisiteFields(locale, documentTerms.requisites),
    hasTerms: documentTerms.hasTerms,
    hasRequisites: documentTerms.hasRequisites,
    signature: documentTerms.signatureDataUrl,
    stamp: documentTerms.stampDataUrl,
    hasSignature: documentTerms.hasSignature,
    hasStamp: documentTerms.hasStamp,
    share,
    accentColor: optional(profile?.accentColor),
  };
}

function buildSections(
  sections: PdfSectionSource[],
  totals: ReturnType<typeof computeEstimateDocument>["sections"],
): { sections: EstimatePdfSection[] } {
  return {
    sections: sections.map((section, sectionIndex) => {
      const sectionNumber = sectionIndex + 1;
      const sectionTotals = totals[sectionIndex];

      return {
        number: sectionNumber,
        title: section.title,
        totalLabel: formatRub(sectionTotals?.totalMinor ?? 0),
        items: section.items.map((item, itemIndex) => ({
          number: `${sectionNumber}.${itemIndex + 1}`,
          name: item.name,
          unit: item.unit,
          quantityLabel: formatQuantityMilli(item.quantityMilli),
          unitPriceLabel: formatRub(item.unitPriceMinor),
          totalLabel: formatRub(sectionTotals?.lineTotalsMinor[itemIndex] ?? 0),
        })),
      };
    }),
  };
}

export type PdfFilenameSource = {
  number: string | null;
  documentDate: Date | null;
  createdAt: Date;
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

/**
 * "Смета-12-2026-12-02.pdf": the document word in the customer's language,
 * then the number and the ISO document date.
 */
export function estimatePdfFilename(
  source: PdfFilenameSource,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const number = source.number ? filenamePart(source.number) : "";
  const date = isoDate(source.documentDate ?? source.createdAt);

  return (
    [t(locale, "pdf.filenameEstimate"), number, date]
      .filter((part) => part.length > 0)
      .join("-") + ".pdf"
  );
}

function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase(),
  );
}

/**
 * A Cyrillic-safe Content-Disposition. The quoted filename is an ASCII
 * fallback for old clients; modern clients read the RFC 5987 parameter.
 */
export function pdfContentDisposition(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "");
  const ascii = fallback === "" || fallback === ".pdf" ? "smeta.pdf" : fallback;

  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(filename)}`;
}
