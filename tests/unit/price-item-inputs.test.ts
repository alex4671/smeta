import { describe, expect, it } from "vitest";

import {
  parseBulkPriceItemInput,
  parsePriceItemInput,
} from "../../app/lib/price-list/inputs";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
}

const VALID = {
  kind: "work",
  name: "  Укладка плитки  ",
  unit: " м² ",
  price: "1 200,50",
  cost: "700",
  category: "  Плитка  ",
  sku: " A-12 ",
  supplier: " Стройбаза ",
};

describe("price item form parsing", () => {
  it("parses every field and normalizes the text", () => {
    const parsed = parsePriceItemInput(form(VALID));

    expect(parsed).toEqual({
      ok: true,
      value: {
        kind: "work",
        name: "Укладка плитки",
        unit: "м²",
        priceMinor: 120_050,
        costMinor: 70_000,
        category: "Плитка",
        sku: "A-12",
        supplier: "Стройбаза",
      },
    });
  });

  it("treats an empty cost and empty optional fields as absent", () => {
    const parsed = parsePriceItemInput(
      form({ ...VALID, cost: "", sku: "", supplier: "", category: "" }),
    );

    expect(parsed.ok && parsed.value).toMatchObject({
      costMinor: 0,
      sku: null,
      supplier: null,
      category: "",
    });
  });

  it("rejects an unknown kind", () => {
    expect(parsePriceItemInput(form({ ...VALID, kind: "service" }))).toEqual({
      ok: false,
      error: "Выберите вид позиции: работа или материал.",
    });
  });

  it("rejects an empty name or unit", () => {
    expect(parsePriceItemInput(form({ ...VALID, name: "  " }))).toMatchObject({
      ok: false,
    });
    expect(parsePriceItemInput(form({ ...VALID, unit: "" }))).toMatchObject({
      ok: false,
    });
  });

  it("rejects a price that is not a ruble amount", () => {
    expect(
      parsePriceItemInput(form({ ...VALID, price: "1 200,555" })),
    ).toMatchObject({ ok: false });
    expect(parsePriceItemInput(form({ ...VALID, price: "" }))).toMatchObject({
      ok: false,
    });
  });

  it("rejects text longer than its limit", () => {
    expect(
      parsePriceItemInput(form({ ...VALID, name: "я".repeat(501) })),
    ).toMatchObject({ ok: false });
    expect(
      parsePriceItemInput(form({ ...VALID, category: "я".repeat(101) })),
    ).toMatchObject({ ok: false });
  });
});

describe("bulk price editing", () => {
  it("parses a new price and category together", () => {
    expect(
      parseBulkPriceItemInput(form({ price: "1500", category: " Новая " })),
    ).toEqual({
      ok: true,
      value: { priceMinor: 150_000, category: "Новая" },
    });
  });

  it("allows changing only one of the fields", () => {
    expect(parseBulkPriceItemInput(form({ price: "990" }))).toEqual({
      ok: true,
      value: { priceMinor: 99_000 },
    });
    expect(parseBulkPriceItemInput(form({ category: "Полы" }))).toEqual({
      ok: true,
      value: { category: "Полы" },
    });
  });

  it("refuses an empty batch and an invalid price", () => {
    expect(parseBulkPriceItemInput(form({ price: "", category: "" }))).toEqual({
      ok: false,
      error: "Укажите новую цену или категорию.",
    });
    expect(parseBulkPriceItemInput(form({ price: "не число" }))).toMatchObject({
      ok: false,
    });
  });
});
