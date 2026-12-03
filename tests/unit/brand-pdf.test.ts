import { describe, expect, it } from "vitest";

import {
  applyBrandToProfile,
  brandPdfAssets,
  resolveBrand,
  type BrandSettingsSource,
} from "../../app/lib/brand/brand";
import {
  entitlementsForTier,
  freeEntitlements,
  type Entitlements,
} from "../../app/lib/billing/entitlements";
import { DEFAULT_LOCALE } from "../../app/lib/i18n/locale";
import { buildInvoicePdfView } from "../../app/lib/invoices/invoice-pdf-view";
import { pdfAccessFromEntitlements } from "../../app/lib/estimates/pdf-access";
import {
  buildEstimatePdfView,
  type PdfEstimateSource,
  type PdfProfileSource,
} from "../../app/lib/estimates/pdf-view";

const LOGO = "data:image/png;base64,AAAA";

function profile(): PdfProfileSource {
  return {
    displayName: "Бригада Ивана",
    phone: "+7 900 111-22-33",
    email: "brigada@example.com",
    address: "Москва",
    logoDataUrl: LOGO,
  };
}

function settings(): BrandSettingsSource {
  return {
    brandName: "СтройМастер",
    accentColor: "#c2410c",
    customDomain: "master.ru",
    domainVerifiedAt: new Date("2026-12-01T00:00:00Z"),
  };
}

function flags(entitlements: Entitlements) {
  return {
    whiteLabel: entitlements.features.whiteLabel,
    contractorLogo: entitlements.features.contractorLogo,
    pdfWithoutAttribution: entitlements.features.pdfWithoutAttribution,
  };
}

function estimate(): PdfEstimateSource {
  return {
    title: "Ремонт квартиры",
    number: "12",
    documentDate: new Date("2026-12-02T00:00:00Z"),
    validUntil: null,
    clientName: "Иван Петров",
    clientPhone: null,
    objectName: null,
    address: null,
    note: null,
    createdAt: new Date("2026-12-01T00:00:00Z"),
    adjustment: { kind: "none", basisPoints: 0 },
    sections: [
      {
        title: "Работы",
        items: [
          {
            name: "Поклейка обоев",
            unit: "м²",
            quantityMilli: 1_000,
            unitPriceMinor: 100_000,
          },
        ],
      },
    ],
  };
}

const INVOICE_SNAPSHOT = JSON.stringify({
  schemaVersion: 1,
  seller: {
    name: "ИП Иванов",
    requisites: [{ field: "inn", label: "ИНН", value: "7701234567" }],
  },
  buyer: { name: "Иван Петров", phone: null },
  basis: {
    title: "Ремонт квартиры",
    number: "12",
    documentDate: "2026-12-02T00:00:00.000Z",
    variant: "standard",
    revisionNumber: 1,
  },
  objectName: null,
  address: null,
});

describe("white-label PDF assets", () => {
  it("renames the estimate contractor and adds the accent on Бизнес", () => {
    const entitlements = entitlementsForTier("business", "business-monthly");
    const view = buildEstimatePdfView(
      estimate(),
      applyBrandToProfile(
        profile(),
        resolveBrand(profile(), settings(), flags(entitlements)),
      ),
      pdfAccessFromEntitlements(entitlements),
    );

    expect(view.contractor.name).toBe("СтройМастер");
    expect(view.contractor.logo).toBe(LOGO);
    expect(view.accentColor).toBe("#c2410c");
    expect(view.watermark).toBe(false);
  });

  it("keeps the free document clean of the saved brand and logo", () => {
    const entitlements = freeEntitlements();
    const view = buildEstimatePdfView(
      estimate(),
      applyBrandToProfile(
        profile(),
        resolveBrand(profile(), settings(), flags(entitlements)),
      ),
      pdfAccessFromEntitlements(entitlements),
    );

    expect(view.contractor.name).toBe("Бригада Ивана");
    expect(view.contractor.logo).toBeNull();
    expect(view.accentColor).toBeNull();
    expect(view.watermark).toBe(true);
  });

  it("passes the accent and logo into an invoice view", () => {
    const entitlements = entitlementsForTier("business", "business-monthly");
    const brandView = resolveBrand(profile(), settings(), flags(entitlements));
    const view = buildInvoicePdfView(
      {
        number: "СЧ-2026-0001",
        documentDate: new Date("2026-12-02T00:00:00Z"),
        amountMinor: 100_000,
        purpose: "Оплата по смете",
        status: "issued",
        snapshot: INVOICE_SNAPSHOT,
      },
      null,
      pdfAccessFromEntitlements(entitlements),
      DEFAULT_LOCALE,
      brandPdfAssets(brandView),
    );

    expect(view?.brand).toEqual({
      accentColor: "#c2410c",
      logo: LOGO,
      name: "СтройМастер",
    });
    expect(view?.watermark).toBe(false);
  });
});
