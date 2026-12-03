import { describe, expect, it } from "vitest";

import {
  parseDocumentTerms,
  resolveDocumentTerms,
  type DocumentTermsInput,
} from "../../app/lib/estimates/terms";

const profile: DocumentTermsInput & {
  displayName: string;
  signatureDataUrl: string | null;
  stampDataUrl: string | null;
} = {
  displayName: "Бригада Ивана",
  legalName: "ИП Иванов Иван Иванович",
  inn: "7701234567",
  ogrn: "321770000000001",
  bankName: "Т-Банк",
  bankAccount: "40802810000000000001",
  bankBik: "044525974",
  bankCorrAccount: "30101810145250000974",
  termsIncluded: "Работы и материалы по смете.",
  termsExcluded: "Демонтаж сверх сметы.",
  termsDates: "30 рабочих дней.",
  termsPayment: "Аванс 50%, остаток после приёмки.",
  termsWarranty: "12 месяцев на работы.",
  termsForceMajeure: "Сроки сдвигаются при форс-мажоре.",
  signatureDataUrl: "data:image/png;base64,AAAA",
  stampDataUrl: "data:image/jpeg;base64,BBBB",
};

describe("document terms resolution", () => {
  it("inherits every term and requisite from the profile", () => {
    const resolved = resolveDocumentTerms({}, profile);

    expect(resolved.terms).toEqual([
      {
        field: "termsIncluded",
        label: "Что входит в стоимость",
        text: "Работы и материалы по смете.",
      },
      {
        field: "termsExcluded",
        label: "Что не входит в стоимость",
        text: "Демонтаж сверх сметы.",
      },
      {
        field: "termsDates",
        label: "Сроки выполнения",
        text: "30 рабочих дней.",
      },
      {
        field: "termsPayment",
        label: "Порядок оплаты",
        text: "Аванс 50%, остаток после приёмки.",
      },
      {
        field: "termsWarranty",
        label: "Гарантия",
        text: "12 месяцев на работы.",
      },
      {
        field: "termsForceMajeure",
        label: "Форс-мажор",
        text: "Сроки сдвигаются при форс-мажоре.",
      },
    ]);
    expect(resolved.hasTerms).toBe(true);
    expect(resolved.requisites).toEqual([
      {
        field: "legalName",
        label: "Исполнитель",
        value: "ИП Иванов Иван Иванович",
      },
      { field: "inn", label: "ИНН", value: "7701234567" },
      { field: "ogrn", label: "ОГРН / ОГРНИП", value: "321770000000001" },
      { field: "bankName", label: "Банк", value: "Т-Банк" },
      {
        field: "bankAccount",
        label: "Расчётный счёт",
        value: "40802810000000000001",
      },
      { field: "bankBik", label: "БИК", value: "044525974" },
      {
        field: "bankCorrAccount",
        label: "Корреспондентский счёт",
        value: "30101810145250000974",
      },
    ]);
    expect(resolved.hasRequisites).toBe(true);
    expect(resolved.signatureDataUrl).toBe("data:image/png;base64,AAAA");
    expect(resolved.stampDataUrl).toBe("data:image/jpeg;base64,BBBB");
    expect(resolved.hasSignature).toBe(true);
    expect(resolved.hasStamp).toBe(true);
  });

  it("lets the estimate override a term and keeps the inherited rest", () => {
    const resolved = resolveDocumentTerms(
      {
        termsPayment: "Аванс 30%, 40% по этапу, 30% после приёмки.",
        termsWarranty: "  ",
        inn: "7712345678",
      },
      profile,
    );

    expect(
      resolved.terms.find((term) => term.field === "termsPayment")?.text,
    ).toBe("Аванс 30%, 40% по этапу, 30% после приёмки.");
    expect(
      resolved.terms.find((term) => term.field === "termsWarranty")?.text,
    ).toBe("12 месяцев на работы.");
    expect(
      resolved.requisites.find((item) => item.field === "inn")?.value,
    ).toBe("7712345678");
  });

  it("falls back to the profile name when no legal name is set", () => {
    const resolved = resolveDocumentTerms(
      {},
      {
        displayName: "Бригада Ивана",
      },
    );

    expect(resolved.requisites).toEqual([
      { field: "legalName", label: "Исполнитель", value: "Бригада Ивана" },
    ]);
    expect(resolved.hasTerms).toBe(false);
    expect(resolved.hasSignature).toBe(false);
    expect(resolved.hasStamp).toBe(false);
  });

  it("uses only the estimate when there is no profile", () => {
    const resolved = resolveDocumentTerms(
      { termsIncluded: "Стены и пол.", inn: "7700000000" },
      null,
    );

    expect(resolved.terms).toEqual([
      {
        field: "termsIncluded",
        label: "Что входит в стоимость",
        text: "Стены и пол.",
      },
    ]);
    expect(resolved.requisites).toEqual([
      { field: "inn", label: "ИНН", value: "7700000000" },
    ]);
    expect(resolved.signatureDataUrl).toBeNull();
  });
});

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

describe("document terms parsing", () => {
  it("trims values and stores an empty field as an inherited null", () => {
    const parsed = parseDocumentTerms(
      form({
        termsIncluded: "  Работы и материалы.  ",
        termsPayment: "   ",
        inn: " 7701234567 ",
      }),
    );

    expect(parsed).toEqual({
      ok: true,
      value: {
        termsIncluded: "Работы и материалы.",
        termsExcluded: null,
        termsDates: null,
        termsPayment: null,
        termsWarranty: null,
        termsForceMajeure: null,
        legalName: null,
        inn: "7701234567",
        ogrn: null,
        bankName: null,
        bankAccount: null,
        bankBik: null,
        bankCorrAccount: null,
      },
    });
  });

  it("rejects a term over its limit with a readable message", () => {
    const parsed = parseDocumentTerms(
      form({ termsIncluded: "я".repeat(2001) }),
    );

    expect(parsed).toEqual({
      ok: false,
      error: "Что входит в стоимость не длиннее 2000 символов.",
    });
  });

  it("rejects an over-long requisite", () => {
    const parsed = parseDocumentTerms(form({ inn: "1".repeat(201) }));

    expect(parsed).toEqual({
      ok: false,
      error: "ИНН не длиннее 200 символов.",
    });
  });
});
