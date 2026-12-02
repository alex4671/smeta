import { describe, expect, it } from "vitest";

import {
  buildEstimatePdfView,
  SERVICE_ATTRIBUTION,
  type PdfEstimateSource,
  type PdfProfileSource,
} from "../../app/lib/estimates/pdf-view";

const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lp3JXwAAAABJRU5ErkJggg==";

function estimate(): PdfEstimateSource {
  return {
    title: "Ремонт квартиры",
    number: "12",
    documentDate: new Date(Date.UTC(2026, 11, 2)),
    validUntil: null,
    clientName: "Иван Петров",
    clientPhone: null,
    objectName: null,
    address: null,
    note: null,
    createdAt: new Date(Date.UTC(2026, 11, 1)),
    adjustment: { kind: "none", basisPoints: 0 },
    sections: [],
  };
}

function profile(): PdfProfileSource {
  return {
    displayName: "Бригада Ивана",
    phone: "+7 900 111-22-33",
    email: null,
    address: null,
    logoDataUrl: LOGO,
  };
}

describe("PDF service access", () => {
  it("marks a free document with the service attribution and hides the logo", () => {
    const view = buildEstimatePdfView(estimate(), profile(), { pro: false });

    expect(view.watermark).toBe(true);
    expect(view.contractor.logo).toBeNull();
    expect(view.contractor.name).toBe("Бригада Ивана");
  });

  it("keeps a Pro document clean and shows the logo", () => {
    const view = buildEstimatePdfView(estimate(), profile(), { pro: true });

    expect(view.watermark).toBe(false);
    expect(view.contractor.logo).toBe(LOGO);
  });

  it("uses the same attribution wording everywhere", () => {
    expect(SERVICE_ATTRIBUTION).toBe("Сделано в Смете");
  });
});
