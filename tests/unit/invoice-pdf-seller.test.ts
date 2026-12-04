import { describe, expect, it } from "vitest";

import { buildInvoiceSnapshot } from "../../app/lib/invoices/invoice";
import { buildInvoicePdfView } from "../../app/lib/invoices/invoice-pdf-view";
import { renderInvoicePdf } from "../../app/lib/invoices/invoice-pdf.server";
import type {
  PdfEstimateSource,
  PdfProfileSource,
} from "../../app/lib/estimates/pdf-view";
import { pdfText } from "../e2e/pdf-text";

const document: PdfEstimateSource = {
  title: "Ремонт кухни",
  number: "12/2026",
  documentDate: new Date("2026-12-01T00:00:00.000Z"),
  validUntil: null,
  clientName: "Иван Петров",
  clientPhone: "+7 900 111-22-33",
  objectName: "Квартира",
  address: "ул. Ленина, 14",
  note: null,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  adjustment: { kind: "none", basisPoints: 0 },
  activeVariant: "standard",
  sections: [],
};

const profile: PdfProfileSource = {
  displayName: "Бригада «Ровно»",
  phone: "+7 900 000-00-00",
  email: "brigada@example.com",
  address: "г. Москва, ул. Строителей, 7",
  logoDataUrl: null,
};

describe("invoice PDF seller block", () => {
  it("prints the contractor address under the seller, not the object address", async () => {
    const snapshot = buildInvoiceSnapshot(document, profile, null);
    const view = buildInvoicePdfView(
      {
        number: "СЧ-2026-0001",
        documentDate: new Date("2026-12-03T00:00:00.000Z"),
        amountMinor: 0,
        purpose: "Оплата по смете",
        status: "issued",
        snapshot: JSON.stringify(snapshot),
      },
      null,
      { pro: true },
      "ru",
    );

    expect(view).not.toBeNull();

    const text = await pdfText(await renderInvoicePdf(view!));
    const seller = text.indexOf("Поставщик");
    const buyer = text.indexOf("Покупатель");
    const companyAddress = text.indexOf("г. Москва, ул. Строителей, 7");
    const objectAddress = text.indexOf("ул. Ленина, 14");

    expect(seller).toBeGreaterThan(-1);
    expect(buyer).toBeGreaterThan(seller);
    expect(companyAddress).toBeGreaterThan(seller);
    expect(companyAddress).toBeLessThan(buyer);
    expect(objectAddress).toBeGreaterThan(buyer);
  });
});
