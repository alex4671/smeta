import { describe, expect, it } from "vitest";

import {
  ESTIMATE_TEMPLATES,
  findEstimateTemplate,
} from "../../app/lib/estimates/templates";

const EXPECTED_TITLES = ["Ремонт квартиры", "Санузел", "Электромонтаж"];

describe("estimate templates", () => {
  it("offers the three templates the product promises", () => {
    expect(ESTIMATE_TEMPLATES.map((template) => template.title)).toEqual(
      EXPECTED_TITLES,
    );
    expect(
      new Set(ESTIMATE_TEMPLATES.map((template) => template.id)).size,
    ).toBe(ESTIMATE_TEMPLATES.length);
  });

  it("describes what every template contains", () => {
    for (const template of ESTIMATE_TEMPLATES) {
      expect(template.description.trim().length).toBeGreaterThan(0);
      expect(template.sections.length).toBeGreaterThanOrEqual(2);

      for (const section of template.sections) {
        expect(section.title.trim().length).toBeGreaterThan(0);
        expect(section.items.length).toBeGreaterThan(0);
      }
    }
  });

  it("gives every line a name, a unit and an editable example price", () => {
    for (const template of ESTIMATE_TEMPLATES) {
      for (const section of template.sections) {
        for (const item of section.items) {
          expect(item.name.trim().length).toBeGreaterThan(0);
          expect(item.unit.trim().length).toBeGreaterThan(0);
          expect(Number.isSafeInteger(item.quantityMilli)).toBe(true);
          expect(item.quantityMilli).toBeGreaterThan(0);
          expect(Number.isSafeInteger(item.unitPriceMinor)).toBe(true);
          expect(item.unitPriceMinor).toBeGreaterThan(0);
        }
      }
    }
  });

  it("finds a template by id and answers null for an unknown one", () => {
    const [first] = ESTIMATE_TEMPLATES;

    expect(first).toBeDefined();
    expect(findEstimateTemplate(first!.id)).toBe(first);
    expect(findEstimateTemplate("missing")).toBeNull();
    expect(findEstimateTemplate("")).toBeNull();
  });
});
