import { describe, expect, it } from "vitest";

import {
  formatDateInput,
  parseAdjustmentInput,
  parseDateInput,
  parseEstimateMeta,
  parseItemInput,
} from "../../app/lib/estimates/inputs";

function form(entries: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(entries)) {
    data.set(name, value);
  }

  return data;
}

describe("estimate meta parsing", () => {
  it("keeps every document field and turns blanks into null", () => {
    const parsed = parseEstimateMeta(
      form({
        title: "  Ремонт квартиры  ",
        number: "12/2026",
        documentDate: "2026-12-02",
        validUntil: "2027-01-15",
        clientName: "Иван",
        clientPhone: "+7 900 000-00-00",
        objectName: "Квартира",
        address: "Ленина, 1",
        note: "Две недели",
      }),
    );

    expect(parsed).toMatchObject({
      ok: true,
      value: {
        title: "Ремонт квартиры",
        number: "12/2026",
        clientName: "Иван",
        clientPhone: "+7 900 000-00-00",
        objectName: "Квартира",
        address: "Ленина, 1",
        note: "Две недели",
      },
    });

    if (!parsed.ok) throw new Error("expected the meta block to parse");

    expect(formatDateInput(parsed.value.documentDate)).toBe("2026-12-02");
    expect(formatDateInput(parsed.value.validUntil)).toBe("2027-01-15");
  });

  it("stores an empty optional field as null", () => {
    const parsed = parseEstimateMeta(form({ title: "Смета" }));

    expect(parsed).toMatchObject({
      ok: true,
      value: {
        title: "Смета",
        number: null,
        documentDate: null,
        validUntil: null,
        clientName: null,
        clientPhone: null,
        objectName: null,
        address: null,
        note: null,
      },
    });
  });

  it("rejects an empty title and an impossible date", () => {
    expect(parseEstimateMeta(form({ title: " " }))).toMatchObject({
      ok: false,
      error: "Укажите название сметы.",
    });
    expect(
      parseEstimateMeta(form({ title: "Смета", documentDate: "2026-02-30" })),
    ).toMatchObject({ ok: false });
    expect(parseDateInput("02.12.2026")).toMatchObject({ ok: false });
  });
});

describe("item parsing", () => {
  it("accepts a comma or dot quantity and rubles", () => {
    expect(
      parseItemInput(
        form({
          name: "Поклейка",
          unit: "м²",
          quantity: "12,5",
          unitPrice: "1 000,50",
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        name: "Поклейка",
        unit: "м²",
        quantityMilli: 12_500,
        unitPriceMinor: 100_050,
      },
    });
    expect(
      parseItemInput(
        form({
          name: "Поклейка",
          unit: "м²",
          quantity: "12.5",
          unitPrice: "1000",
        }),
      ),
    ).toMatchObject({ ok: true, value: { quantityMilli: 12_500 } });
  });

  it("says what to fix", () => {
    expect(
      parseItemInput(
        form({ name: "", unit: "шт.", quantity: "1", unitPrice: "1" }),
      ),
    ).toMatchObject({
      ok: false,
      error: "Укажите название работы или материала.",
    });
    expect(
      parseItemInput(
        form({ name: "Работа", unit: "", quantity: "1", unitPrice: "1" }),
      ),
    ).toMatchObject({ ok: false, error: "Укажите единицу измерения." });
    expect(
      parseItemInput(
        form({
          name: "Работа",
          unit: "шт.",
          quantity: "1,2345",
          unitPrice: "1",
        }),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseItemInput(
        form({
          name: "Работа",
          unit: "шт.",
          quantity: "1",
          unitPrice: "1,234",
        }),
      ),
    ).toMatchObject({ ok: false });
  });

  it("rejects a safe-looking quantity and price whose line overflows", () => {
    expect(
      parseItemInput(
        form({
          name: "Работа",
          unit: "шт.",
          quantity: "999999999999",
          unitPrice: "999999999999",
        }),
      ),
    ).toMatchObject({
      ok: false,
      error: "Слишком большое количество или цена. Уменьшите значение.",
    });
  });
});

describe("adjustment parsing", () => {
  it("turns a percent into basis points", () => {
    expect(
      parseAdjustmentInput(
        form({ adjustmentKind: "discount", adjustmentPercent: "12,5" }),
      ),
    ).toEqual({ ok: true, value: { kind: "discount", basisPoints: 1_250 } });
    expect(
      parseAdjustmentInput(
        form({ adjustmentKind: "markup", adjustmentPercent: "1000" }),
      ),
    ).toEqual({ ok: true, value: { kind: "markup", basisPoints: 100_000 } });
    expect(
      parseAdjustmentInput(
        form({ adjustmentKind: "none", adjustmentPercent: "10" }),
      ),
    ).toEqual({ ok: true, value: { kind: "none", basisPoints: 0 } });
    // The field is always rendered; its value must not reject "none".
    expect(
      parseAdjustmentInput(
        form({ adjustmentKind: "none", adjustmentPercent: "не число" }),
      ),
    ).toEqual({ ok: true, value: { kind: "none", basisPoints: 0 } });
    expect(parseAdjustmentInput(form({ adjustmentKind: "none" }))).toEqual({
      ok: true,
      value: { kind: "none", basisPoints: 0 },
    });
  });

  it("rejects a discount over 100% and a markup over 1000%", () => {
    expect(
      parseAdjustmentInput(
        form({ adjustmentKind: "discount", adjustmentPercent: "101" }),
      ),
    ).toMatchObject({
      ok: false,
      error: "Скидка не может быть больше 100%.",
    });
    expect(
      parseAdjustmentInput(
        form({ adjustmentKind: "markup", adjustmentPercent: "1000,01" }),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseAdjustmentInput(form({ adjustmentKind: "gift" })),
    ).toMatchObject({ ok: false });
  });
});
