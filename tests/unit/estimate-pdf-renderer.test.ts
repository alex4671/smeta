import { describe, expect, it } from "vitest";

import {
  buildEstimatePdfView,
  type PdfEstimateSource,
  type PdfProfileSource,
} from "../../app/lib/estimates/pdf-view";
import { renderEstimatePdf } from "../../app/lib/estimates/pdf.server";
import { qrPngDataUrl } from "../../app/lib/estimates/share-qr.server";

const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function source(): PdfEstimateSource {
  return {
    title: "Ремонт квартиры",
    number: "12",
    documentDate: new Date(Date.UTC(2026, 11, 2)),
    validUntil: new Date(Date.UTC(2027, 0, 15)),
    clientName: "Иван Петров",
    clientPhone: "+7 900 000-00-00",
    objectName: "Квартира на Ленина",
    address: "ул. Ленина, 1",
    note: "Цены действительны две недели.",
    createdAt: new Date(Date.UTC(2026, 11, 1)),
    adjustment: { kind: "discount", basisPoints: 1_000 },
    sections: [
      {
        title: "Работы",
        items: [
          {
            name: "Поклейка обоев с выравниванием стен и подготовкой поверхности",
            unit: "м²",
            quantityMilli: 12_500,
            unitPriceMinor: 100_000,
          },
        ],
      },
      { title: "Материалы", items: [] },
    ],
  };
}

describe("PDF renderer", () => {
  it("turns the view model into a real PDF buffer", async () => {
    const buffer = await renderEstimatePdf(
      buildEstimatePdfView(source(), null),
    );

    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buffer.length).toBeGreaterThan(2_000);
  });

  it("renders the contractor logo when the profile has one", async () => {
    const view = buildEstimatePdfView(source(), {
      displayName: "Бригада Ивана",
      phone: "+7 900 111-22-33",
      email: "brigada@example.com",
      address: "г. Москва, ул. Строителей, 7",
      logoDataUrl: LOGO,
    });

    const buffer = await renderEstimatePdf(view);

    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buffer.length).toBeGreaterThan(2_000);
  });

  it("renders a second page for terms, requisites and the sign-off", async () => {
    const profile: PdfProfileSource = {
      displayName: "Бригада Ивана",
      phone: "+7 900 111-22-33",
      email: "brigada@example.com",
      address: "г. Москва, ул. Строителей, 7",
      logoDataUrl: null,
      legalName: "ИП Иванов Иван Иванович",
      inn: "7701234567",
      termsIncluded: "Работы и материалы по смете.",
      termsPayment: "Аванс 50%, остаток после приёмки.",
      signatureDataUrl: LOGO,
      stampDataUrl: LOGO,
    };
    const view = buildEstimatePdfView(
      source(),
      profile,
      { pro: false },
      { approvedAt: new Date(Date.UTC(2026, 11, 3)) },
      {
        url: "https://smeta.example/s/v2.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBB",
        qrDataUrl: LOGO,
      },
    );
    const buffer = await renderEstimatePdf(view);
    const pages = buffer.toString("latin1").match(/\/Type\s*\/Page\b/g);

    expect(pages).toHaveLength(2);
  });

  it("embeds the server QR image in the PDF", async () => {
    const url =
      "https://smeta.example/s/v2.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBB";
    const view = buildEstimatePdfView(source(), null, { pro: true }, null, {
      url,
      qrDataUrl: qrPngDataUrl(url),
    });
    const buffer = await renderEstimatePdf(view);

    expect(buffer.toString("latin1")).toContain("/Subtype /Image");
  });
});
