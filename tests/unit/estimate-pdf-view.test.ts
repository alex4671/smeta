import { describe, expect, it } from "vitest";

import {
  buildEstimatePdfView,
  estimatePdfFilename,
  pdfContentDisposition,
  type PdfEstimateSource,
  type PdfProfileSource,
} from "../../app/lib/estimates/pdf-view";

const documentDate = new Date(Date.UTC(2026, 11, 2));
const createdAt = new Date(Date.UTC(2026, 11, 1));

function estimate(
  overrides: Partial<PdfEstimateSource> = {},
): PdfEstimateSource {
  return {
    title: "Ремонт квартиры",
    number: "12",
    documentDate,
    validUntil: new Date(Date.UTC(2027, 0, 15)),
    clientName: "Иван Петров",
    clientPhone: "+7 900 000-00-00",
    objectName: "Квартира на Ленина",
    address: "ул. Ленина, 1",
    note: "Цены действительны две недели.",
    createdAt,
    adjustment: { kind: "none", basisPoints: 0 },
    sections: [
      {
        title: "Работы",
        items: [
          {
            name: "Поклейка обоев",
            unit: "м²",
            quantityMilli: 12_500,
            unitPriceMinor: 100_000,
          },
          {
            name: "Шпаклёвка",
            unit: "м²",
            quantityMilli: 2_000,
            unitPriceMinor: 4_999,
          },
        ],
      },
      { title: "Материалы", items: [] },
    ],
    ...overrides,
  };
}

function profile(overrides: Partial<PdfProfileSource> = {}): PdfProfileSource {
  return {
    displayName: "Бригада Ивана",
    phone: "+7 900 111-22-33",
    email: "brigada@example.com",
    address: "г. Москва, ул. Строителей, 7",
    logoDataUrl: null,
    ...overrides,
  };
}

describe("estimate PDF view model", () => {
  it("keeps section and item order and formats every total", () => {
    const view = buildEstimatePdfView(estimate(), null);

    expect(view.sections.map((section) => section.title)).toEqual([
      "Работы",
      "Материалы",
    ]);
    expect(view.sections[0]?.number).toBe(1);
    expect(
      view.sections[0]?.items.map((item) => [item.number, item.name]),
    ).toEqual([
      ["1.1", "Поклейка обоев"],
      ["1.2", "Шпаклёвка"],
    ]);
    expect(view.sections[0]?.items[0]).toMatchObject({
      quantityLabel: "12,5",
      unitPriceLabel: "1 000 ₽",
      totalLabel: "12 500 ₽",
    });
    expect(view.sections[0]?.items[1]?.totalLabel).toBe("99,98 ₽");
    expect(view.sections[0]?.totalLabel).toBe("12 599,98 ₽");
    expect(view.subtotalLabel).toBe("12 599,98 ₽");
    expect(view.adjustment).toBeNull();
    expect(view.totalLabel).toBe("12 599,98 ₽");
  });

  it("applies a discount once to the subtotal", () => {
    const view = buildEstimatePdfView(
      estimate({ adjustment: { kind: "discount", basisPoints: 1_000 } }),
      null,
    );

    expect(view.adjustment).toEqual({
      kind: "discount",
      label: "Скидка 10%",
      amountLabel: "−1 260 ₽",
    });
    expect(view.totalLabel).toBe("11 339,98 ₽");
  });

  it("applies a markup once to the subtotal", () => {
    const view = buildEstimatePdfView(
      estimate({ adjustment: { kind: "markup", basisPoints: 1_000 } }),
      null,
    );

    expect(view.adjustment).toEqual({
      kind: "markup",
      label: "Наценка 10%",
      amountLabel: "1 260 ₽",
    });
    expect(view.totalLabel).toBe("13 859,98 ₽");
  });

  it("keeps an empty section and renders a zero total", () => {
    const view = buildEstimatePdfView(estimate(), null);
    const empty = view.sections[1];

    expect(empty).toMatchObject({
      number: 2,
      title: "Материалы",
      items: [],
      totalLabel: "0 ₽",
    });
  });

  it("handles an estimate with no sections at all", () => {
    const view = buildEstimatePdfView(estimate({ sections: [] }), null);

    expect(view.sections).toEqual([]);
    expect(view.hasSections).toBe(false);
    expect(view.subtotalLabel).toBe("0 ₽");
    expect(view.totalLabel).toBe("0 ₽");
  });

  it("keeps long names intact instead of truncating them", () => {
    const longName = "Очень длинное название работы ".repeat(12).trim();
    const longSection = "Раздел с длинным названием ".repeat(8).trim();
    const view = buildEstimatePdfView(
      estimate({
        sections: [
          {
            title: longSection,
            items: [
              {
                name: longName,
                unit: "м²",
                quantityMilli: 1_000,
                unitPriceMinor: 1_000,
              },
            ],
          },
        ],
      }),
      null,
    );

    expect(view.sections[0]?.title).toBe(longSection);
    expect(view.sections[0]?.items[0]?.name).toBe(longName);
  });

  it("renders no logo and no contractor block when the profile is absent", () => {
    const view = buildEstimatePdfView(estimate(), null);

    expect(view.hasContractor).toBe(false);
    expect(view.contractor).toEqual({
      name: null,
      phone: null,
      email: null,
      address: null,
      logo: null,
    });
  });

  it("carries the contractor contacts and logo when the profile exists", () => {
    const logo =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lp3JXwAAAABJRU5ErkJggg==";
    const view = buildEstimatePdfView(
      estimate(),
      profile({ logoDataUrl: logo }),
    );

    expect(view.hasContractor).toBe(true);
    expect(view.contractor).toEqual({
      name: "Бригада Ивана",
      phone: "+7 900 111-22-33",
      email: "brigada@example.com",
      address: "г. Москва, ул. Строителей, 7",
      logo,
    });
  });

  it("treats blank profile fields as absent", () => {
    const view = buildEstimatePdfView(
      estimate(),
      profile({ displayName: "  ", phone: "", email: null, address: " " }),
    );

    expect(view.hasContractor).toBe(false);
    expect(view.contractor.name).toBeNull();
    expect(view.contractor.phone).toBeNull();
  });

  it("formats document dates for the page", () => {
    const view = buildEstimatePdfView(estimate(), null);

    expect(view.documentDateLabel).toBe("02.12.2026");
    expect(view.validUntilLabel).toBe("15.01.2027");
  });

  it("resolves profile terms and lets the estimate override one", () => {
    const view = buildEstimatePdfView(
      estimate({ termsPayment: "Аванс 30%, остаток после приёмки." }),
      profile({
        inn: "7701234567",
        termsIncluded: "Работы и материалы.",
        termsPayment: "Аванс 50%.",
        signatureDataUrl: "data:image/png;base64,SIG",
        stampDataUrl: "data:image/png;base64,STAMP",
      }),
    );

    expect(view.hasTerms).toBe(true);
    expect(view.terms).toEqual([
      {
        field: "termsIncluded",
        label: "Что входит в стоимость",
        text: "Работы и материалы.",
      },
      {
        field: "termsPayment",
        label: "Порядок оплаты",
        text: "Аванс 30%, остаток после приёмки.",
      },
    ]);
    expect(view.requisites).toEqual([
      {
        field: "legalName",
        label: "Исполнитель",
        value: "Бригада Ивана",
      },
      { field: "inn", label: "ИНН", value: "7701234567" },
    ]);
    expect(view.signature).toBe("data:image/png;base64,SIG");
    expect(view.stamp).toBe("data:image/png;base64,STAMP");
    expect(view.hasSignature).toBe(true);
    expect(view.hasStamp).toBe(true);
  });

  it("carries the public link and QR into the view", () => {
    const share = {
      url: "https://smeta.example/s/v2.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBB",
      qrDataUrl: "data:image/png;base64,QR",
    };
    const view = buildEstimatePdfView(
      estimate(),
      null,
      { pro: true },
      null,
      share,
    );

    expect(view.share).toEqual(share);
  });
});

describe("estimate PDF file name", () => {
  it("uses the estimate number and document date", () => {
    expect(estimatePdfFilename(estimate())).toBe("Смета-12-2026-12-02.pdf");
  });

  it("sanitises a slash in the number", () => {
    expect(estimatePdfFilename(estimate({ number: "12/2026" }))).toBe(
      "Смета-12-2026-2026-12-02.pdf",
    );
  });

  it("falls back to the creation date and omits an empty number", () => {
    expect(
      estimatePdfFilename(
        estimate({ number: null, documentDate: null, createdAt }),
      ),
    ).toBe("Смета-2026-12-01.pdf");
  });

  it("puts the Cyrillic name in an RFC 5987 parameter", () => {
    const header = pdfContentDisposition("Смета-12-2026-12-02.pdf");

    expect(header).toContain("filename*=UTF-8''");
    expect(header).toContain(encodeURIComponent("Смета-12-2026-12-02.pdf"));
    expect(header).not.toContain("Смета");
  });
});
