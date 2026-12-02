import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  isPriceItemKind,
  matchesPriceItemSearch,
  normalizePriceItemCategory,
  normalizePriceItemName,
  priceItemKindLabel,
} from "../../app/lib/price-list/price-items";

describe("price item name normalization", () => {
  it("trims, collapses whitespace and lowercases the name", () => {
    expect(normalizePriceItemName("  Укладка   ПЛИТКИ \n на пол ")).toBe(
      "укладка плитки на пол",
    );
  });

  it("is idempotent for any input", () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const once = normalizePriceItemName(value);

        expect(normalizePriceItemName(once)).toBe(once);
      }),
    );
  });

  it("gives the same key to names that differ only in case or spacing", () => {
    expect(normalizePriceItemName("Поклейка обоев")).toBe(
      normalizePriceItemName("  поклейка   ОБОЕВ "),
    );
  });
});

describe("price item kind", () => {
  it("accepts only work and material", () => {
    expect(isPriceItemKind("work")).toBe(true);
    expect(isPriceItemKind("material")).toBe(true);
    expect(isPriceItemKind("service")).toBe(false);
    expect(isPriceItemKind(null)).toBe(false);
  });

  it("renders Russian labels", () => {
    expect(priceItemKindLabel("work")).toBe("Работа");
    expect(priceItemKindLabel("material")).toBe("Материал");
  });
});

describe("price item search", () => {
  const tile = { name: "Укладка плитки", category: "Плитка" };

  it("matches name and category without case", () => {
    expect(matchesPriceItemSearch(tile, "плитк")).toBe(true);
    expect(matchesPriceItemSearch(tile, "УКЛАДКА")).toBe(true);
    expect(matchesPriceItemSearch(tile, "плитка")).toBe(true);
  });

  it("matches every item for an empty query", () => {
    expect(matchesPriceItemSearch(tile, "   ")).toBe(true);
  });

  it("does not match a different word", () => {
    expect(matchesPriceItemSearch(tile, "обои")).toBe(false);
  });

  it("matches any substring of the name", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (prefix, suffix) => {
        const name = prefix + "Бетон" + suffix;
        const query = "бетон";

        expect(matchesPriceItemSearch({ name, category: "" }, query)).toBe(
          true,
        );
      }),
    );
  });
});

describe("category normalization", () => {
  it("trims and collapses spacing, keeping the case", () => {
    expect(normalizePriceItemCategory("  Отделка   стен ")).toBe(
      "Отделка стен",
    );
    expect(normalizePriceItemCategory("")).toBe("");
    expect(normalizePriceItemCategory(null)).toBe("");
  });
});
