import { describe, expect, it } from "vitest";

import {
  buildEstimatePdfView,
  type PdfEstimateSource,
} from "../../app/lib/estimates/pdf-view";

function source(sections: PdfEstimateSource["sections"]): PdfEstimateSource {
  return {
    title: "Санузел",
    number: "7",
    documentDate: new Date(Date.UTC(2026, 11, 2)),
    validUntil: null,
    clientName: "Иван",
    clientPhone: null,
    objectName: "Санузел",
    address: null,
    note: null,
    createdAt: new Date(Date.UTC(2026, 11, 1)),
    adjustment: { kind: "none", basisPoints: 0 },
    sections,
  };
}

const WORK = {
  name: "Укладка плитки",
  unit: "м²",
  quantityMilli: 10_000,
  unitPriceMinor: 150_000,
  kind: "work",
  clientVisible: true,
};

const MATERIAL = {
  name: "Керамогранит",
  unit: "м²",
  quantityMilli: 11_550,
  unitPriceMinor: 90_000,
  kind: "material",
  clientVisible: true,
};

describe("the client PDF view of materials", () => {
  it("shows a visible material and charges for it", () => {
    const view = buildEstimatePdfView(
      source([{ title: "Санузел", items: [WORK, MATERIAL] }]),
      null,
    );

    expect(view.sections[0]?.items.map((item) => item.name)).toEqual([
      "Укладка плитки",
      "Керамогранит",
    ]);
    expect(view.sections[0]?.items[1]).toMatchObject({
      quantityLabel: "11,55",
      unitPriceLabel: "900 ₽",
      totalLabel: "10 395 ₽",
    });
    expect(view.subtotalLabel).toBe("25 395 ₽");
    expect(view.totalLabel).toBe("25 395 ₽");
  });

  it("removes a hidden material from the lines and the total", () => {
    const view = buildEstimatePdfView(
      source([
        {
          title: "Санузел",
          items: [WORK, { ...MATERIAL, clientVisible: false }],
        },
      ]),
      null,
    );

    expect(view.sections[0]?.items).toHaveLength(1);
    expect(view.sections[0]?.items[0]?.name).toBe("Укладка плитки");
    expect(view.subtotalLabel).toBe("15 000 ₽");
    expect(view.totalLabel).toBe("15 000 ₽");
  });

  it("drops a section whose lines are all hidden", () => {
    const view = buildEstimatePdfView(
      source([
        { title: "Работы", items: [WORK] },
        {
          title: "Скрытые материалы",
          items: [{ ...MATERIAL, clientVisible: false }],
        },
        { title: "Пустой раздел", items: [] },
      ]),
      null,
    );

    expect(view.sections.map((section) => section.title)).toEqual([
      "Работы",
      "Пустой раздел",
    ]);
    expect(view.sections.map((section) => section.number)).toEqual([1, 2]);
  });

  it("never carries cost or margin into the client document", () => {
    const view = buildEstimatePdfView(
      source([
        {
          title: "Санузел",
          items: [
            { ...WORK, costPriceMinor: 80_000 },
            { ...MATERIAL, costPriceMinor: 50_000 },
          ],
        },
      ]),
      null,
    );
    const serialised = JSON.stringify(view);

    expect(serialised).not.toContain("costPriceMinor");
    expect(serialised).not.toContain("costMinor");
    expect(serialised).not.toContain("marginMinor");
    expect(serialised).not.toContain("800");
  });

  it("keeps a legacy estimate unchanged", () => {
    const legacy = source([
      {
        title: "Работы",
        items: [
          {
            name: "Поклейка обоев",
            unit: "м²",
            quantityMilli: 12_500,
            unitPriceMinor: 100_000,
          },
        ],
      },
    ]);
    const view = buildEstimatePdfView(legacy, null);

    expect(view.sections[0]?.items).toHaveLength(1);
    expect(view.subtotalLabel).toBe("12 500 ₽");
    expect(view.hasSections).toBe(true);
  });

  it("treats an all-hidden estimate as having no client lines", () => {
    const view = buildEstimatePdfView(
      source([
        {
          title: "Материалы",
          items: [{ ...MATERIAL, clientVisible: false }],
        },
      ]),
      null,
    );

    expect(view.sections).toEqual([]);
    expect(view.hasSections).toBe(false);
    expect(view.totalLabel).toBe("0 ₽");
  });
});
