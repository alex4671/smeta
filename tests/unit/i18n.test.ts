import { describe, expect, it } from "vitest";

import { buildActPdfView } from "../../app/lib/acts/act";
import {
  buildEstimatePdfView,
  estimatePdfFilename,
  type PdfEstimateSource,
  type PdfProfileSource,
} from "../../app/lib/estimates/pdf-view";
import { buildInvoicePdfView } from "../../app/lib/invoices/invoice-pdf-view";
import {
  localizedBudgetVariant,
  localizedEstimateStatus,
  localizedMilestoneKind,
  localizedMilestoneStatus,
  localizedPaymentStatus,
  localizedPhotoKind,
  localizedScheduleKind,
  localizedSchedulePhase,
  localizedRequisiteLabel,
  localizedTermLabel,
} from "../../app/lib/i18n/domain";
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALES,
  localeCookieFromRequest,
  localeHref,
  resolveLocale,
  serializeLocaleCookie,
  withLocaleQuery,
} from "../../app/lib/i18n/locale";
import {
  dictionaryKeys,
  interpolate,
  MESSAGES,
  t,
} from "../../app/lib/i18n/messages";

function request(url: string, cookie?: string): Request {
  return new Request(url, {
    headers: cookie ? { cookie } : {},
  });
}

const documentDate = new Date(Date.UTC(2026, 11, 2));

function estimate(
  overrides: Partial<PdfEstimateSource> = {},
): PdfEstimateSource {
  return {
    title: "Ремонт кухни",
    number: "12",
    documentDate,
    validUntil: new Date(Date.UTC(2027, 0, 15)),
    clientName: "Иван Петров",
    clientPhone: "+7 900 000-00-00",
    objectName: "Квартира",
    address: "ул. Ленина, 1",
    note: null,
    createdAt: documentDate,
    adjustment: { kind: "none", basisPoints: 0 },
    sections: [
      {
        title: "Работы",
        items: [
          {
            name: "Поклейка обоев",
            unit: "м²",
            quantityMilli: 10_000,
            unitPriceMinor: 100_000,
          },
        ],
      },
    ],
    ...overrides,
  };
}

const profile: PdfProfileSource = {
  displayName: "Бригада Ивана",
  phone: "+7 900 111-22-33",
  email: null,
  address: null,
  logoDataUrl: null,
  termsIncluded: "Работы и материалы по смете.",
};

describe("customer locale resolution", () => {
  it("defaults to Russian without a query or cookie", () => {
    expect(resolveLocale(request("https://smeta.test/s/token"))).toBe("ru");
    expect(DEFAULT_LOCALE).toBe("ru");
  });

  it("reads the query parameter and falls back for an unknown one", () => {
    expect(resolveLocale(request("https://smeta.test/s/token?lang=tr"))).toBe(
      "tr",
    );
    expect(resolveLocale(request("https://smeta.test/s/token?lang=de"))).toBe(
      "ru",
    );
    expect(isLocale("uz")).toBe(true);
    expect(isLocale("de")).toBe(false);
  });

  it("remembers the cookie and lets the query win", () => {
    expect(
      resolveLocale(
        request("https://smeta.test/s/token", "other=1; smeta_locale=uz"),
      ),
    ).toBe("uz");
    expect(
      resolveLocale(
        request("https://smeta.test/s/token?lang=en", "smeta_locale=uz"),
      ),
    ).toBe("en");
  });

  it("writes a cookie only for an explicit valid choice", () => {
    expect(
      localeCookieFromRequest(request("https://smeta.test/s/token")),
    ).toBeNull();
    expect(
      localeCookieFromRequest(request("https://smeta.test/s/token?lang=xx")),
    ).toBeNull();

    const cookie = localeCookieFromRequest(
      request("https://smeta.test/s/token?lang=tr"),
    );

    expect(cookie).toContain("smeta_locale=tr");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("SameSite=Lax");
    expect(serializeLocaleCookie("en", true)).toContain("Secure");
  });

  it("rewrites only the language and keeps every other parameter", () => {
    expect(localeHref("/s/t?revision=abc&payment=p1", "en")).toBe(
      "/s/t?revision=abc&payment=p1&lang=en",
    );
    expect(localeHref("/s/t", "uz")).toBe("/s/t?lang=uz");
    expect(withLocaleQuery("/s/t/pdf", "ru")).toBe("/s/t/pdf");
    expect(withLocaleQuery("/s/t/pdf", "tr")).toBe("/s/t/pdf?lang=tr");
  });
});

describe("customer dictionaries", () => {
  const canonical = dictionaryKeys("ru");

  it("define the same keys in every language", () => {
    expect(new Set(LOCALES)).toEqual(new Set(["en", "ru", "tr", "uz"]));

    for (const locale of LOCALES) {
      expect(new Set(dictionaryKeys(locale))).toEqual(new Set(canonical));
    }
  });

  it("have no empty text in any language", () => {
    for (const locale of LOCALES) {
      for (const key of canonical) {
        expect(MESSAGES[locale][key].trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("interpolates parameters and leaves an unknown one visible", () => {
    expect(
      interpolate("Закрыто {closed} из {total}{complete}.", {
        closed: "1 000 ₽",
        total: "5 000 ₽",
        complete: "",
      }),
    ).toBe("Закрыто 1 000 ₽ из 5 000 ₽.");
    expect(interpolate("{known} {unknown}", { known: "ok" })).toBe(
      "ok {unknown}",
    );
    expect(t("ru", "public.total")).toBe("Итого");
    expect(t("en", "public.total")).toBe("Total");
    expect(t("tr", "public.total")).toBe("Toplam");
    expect(t("uz", "public.total")).toBe("Jami");
  });
});

describe("localized domain labels", () => {
  it("translate statuses, variants, photos and payments", () => {
    expect(localizedEstimateStatus("en", "in_progress")).toBe("In progress");
    expect(localizedEstimateStatus("tr", "approved")).toBe("Onaylandı");
    expect(localizedEstimateStatus("uz", "viewed")).toBe("Koʻrilgan");
    expect(localizedBudgetVariant("tr", "comfort")).toBe("Konfor");
    expect(localizedPhotoKind("en", "hidden_work")).toBe("Hidden work");
    expect(localizedMilestoneKind("uz", "advance")).toBe("Avans");
    expect(localizedMilestoneStatus("tr", "partial")).toBe("Kısmen ödendi");
    expect(localizedPaymentStatus("en", "refunded")).toBe("Refunded");
    expect(localizedScheduleKind("tr", "task")).toBe("Görev");
    expect(localizedSchedulePhase("uz", "blocked")).toBe(
      "Oldingi bosqichni kutmoqda",
    );
  });

  it("translate term and requisite captions but keep the stored fallback", () => {
    expect(localizedTermLabel("tr", "termsWarranty")).toBe("Garanti");
    expect(localizedRequisiteLabel("en", "inn", "ИНН")).toBe("Tax ID (INN)");
    expect(localizedRequisiteLabel("en", "unknown", "Своё поле")).toBe(
      "Своё поле",
    );
  });
});

describe("localized PDF view models", () => {
  it("render the estimate shell in the chosen language and keep entered names", () => {
    const view = buildEstimatePdfView(
      estimate({ adjustment: { kind: "discount", basisPoints: 500 } }),
      profile,
      { pro: true },
      { approvedAt: new Date(Date.UTC(2026, 11, 3)) },
      null,
      "tr",
    );

    expect(view.locale).toBe("tr");
    expect(view.title).toBe("Ремонт кухни");
    expect(view.sections[0]?.items[0]?.name).toBe("Поклейка обоев");
    expect(view.sections[0]?.title).toBe("Работы");
    expect(view.adjustment?.label).toBe("İndirim 5%");
    expect(view.approvalLabel).toBe("Onaylandı 03.12.2026");
    expect(view.terms[0]?.label).toBe("Fiyata dahil olanlar");
    expect(view.terms[0]?.text).toBe("Работы и материалы по смете.");
    expect(view.subtotalLabel).toBe("10 000 ₽");
    expect(view.totalLabel).toBe("9 500 ₽");
  });

  it("localize the act and invoice headings", () => {
    const act = buildActPdfView(
      {
        number: "АКТ-2026-0001",
        documentDate,
        amountMinor: 100_000,
        percentBasisPoints: 10_000,
        snapshot: JSON.stringify({
          schemaVersion: 1,
          seller: { name: "Бригада", requisites: [] },
          buyer: { name: "Иван", phone: null },
          basis: {
            title: "Ремонт кухни",
            number: "12",
            documentDate: documentDate.toISOString(),
            variant: "standard",
            revisionNumber: 1,
          },
          objectName: null,
          address: null,
          period: {
            start: documentDate.toISOString(),
            end: documentDate.toISOString(),
          },
          lines: [],
          totals: {
            subtotalMinor: 100_000,
            adjustmentMinor: 0,
            totalMinor: 100_000,
            documentTotalMinor: 100_000,
            percentBasisPoints: 10_000,
          },
        }),
      },
      profile,
      null,
      { pro: true },
      "uz",
    );

    expect(act?.locale).toBe("uz");
    expect(act?.basis.variantLabel).toBe("Standart");

    const invoice = buildInvoicePdfView(
      {
        number: "СЧ-2026-0001",
        documentDate,
        amountMinor: 100_000,
        purpose: "Оплата по смете",
        status: "issued",
        snapshot: JSON.stringify({
          schemaVersion: 1,
          seller: {
            name: "Бригада",
            requisites: [{ field: "inn", label: "ИНН", value: "7701234567" }],
          },
          buyer: { name: "Иван", phone: null },
          basis: {
            title: "Ремонт кухни",
            number: "12",
            documentDate: documentDate.toISOString(),
            variant: "standard",
            revisionNumber: null,
          },
          objectName: null,
          address: null,
        }),
      },
      null,
      { pro: true },
      "en",
    );

    expect(invoice?.locale).toBe("en");
    expect(invoice?.statusLabel).toBe("Issued");
    expect(invoice?.seller.requisites[0]?.label).toBe("Tax ID (INN)");
    expect(invoice?.seller.requisites[0]?.value).toBe("7701234567");
  });

  it("name the file in the customer's language", () => {
    expect(
      estimatePdfFilename(
        { number: "12", documentDate, createdAt: documentDate },
        "en",
      ),
    ).toBe("Estimate-12-2026-12-02.pdf");
    expect(
      estimatePdfFilename(
        { number: null, documentDate: null, createdAt: documentDate },
        "ru",
      ),
    ).toBe("Смета-2026-12-02.pdf");
  });
});
