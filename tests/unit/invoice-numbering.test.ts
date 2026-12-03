import { describe, expect, it } from "vitest";

import {
  buildDefaultInvoicePurpose,
  formatInvoiceNumber,
  nextInvoiceSequence,
  parseInvoiceIssueInput,
  readInvoiceStatus,
  invoiceStatusLabel,
} from "../../app/lib/invoices/invoice";

const date = (iso: string) => new Date(iso + "T00:00:00.000Z");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

describe("invoice numbering", () => {
  it("numbers invoices sequentially inside the document year", () => {
    expect(formatInvoiceNumber(1, date("2026-12-03"))).toBe("СЧ-2026-0001");
    expect(formatInvoiceNumber(42, date("2026-01-01"))).toBe("СЧ-2026-0042");
  });

  it("takes the next free number after the highest one of that year", () => {
    const existing = ["СЧ-2025-0009", "СЧ-2026-0001", "СЧ-2026-0007"];

    expect(nextInvoiceSequence(existing, date("2026-12-03"))).toBe(8);
    expect(nextInvoiceSequence([], date("2026-12-03"))).toBe(1);
    // A year with no invoices starts from one even if other years are full.
    expect(nextInvoiceSequence(existing, date("2027-01-01"))).toBe(1);
    // A hand-written or legacy number never breaks the sequence.
    expect(
      nextInvoiceSequence(["12/2026", "СЧ-2026-0003"], date("2026-06-01")),
    ).toBe(4);
  });
});

describe("invoice defaults", () => {
  it("builds a purpose that names the source estimate", () => {
    expect(
      buildDefaultInvoicePurpose({ title: "Ремонт кухни", number: "12/2026" }),
    ).toBe("Оплата по смете № 12/2026 «Ремонт кухни»");
    expect(
      buildDefaultInvoicePurpose({ title: "Ремонт кухни", number: null }),
    ).toBe("Оплата по смете «Ремонт кухни»");
  });

  it("reads only the known statuses and labels them", () => {
    expect(readInvoiceStatus("issued")).toBe("issued");
    expect(readInvoiceStatus("paid")).toBe("paid");
    expect(readInvoiceStatus("canceled")).toBe("canceled");
    expect(readInvoiceStatus("nope")).toBeNull();
    expect(invoiceStatusLabel("issued")).toBe("Выставлен");
    expect(invoiceStatusLabel("paid")).toBe("Оплачен");
    expect(invoiceStatusLabel("canceled")).toBe("Отменён");
  });
});

describe("invoice issue form", () => {
  it("accepts a date, purpose and optional revision", () => {
    const parsed = parseInvoiceIssueInput(
      form({
        documentDate: "2026-12-03",
        purpose: "  Оплата ремонта кухни  ",
        revisionId: "revision-1",
      }),
    );

    expect(parsed).toEqual({
      ok: true,
      value: {
        documentDate: date("2026-12-03"),
        purpose: "Оплата ремонта кухни",
        revisionId: "revision-1",
      },
    });
  });

  it("leaves the purpose blank for the default and removes an empty revision", () => {
    const parsed = parseInvoiceIssueInput(
      form({ revisionId: "", purpose: "  " }),
    );

    expect(parsed).toMatchObject({
      ok: true,
      value: { purpose: null, revisionId: null, documentDate: null },
    });
  });

  it("rejects a bad date and an over-long purpose", () => {
    expect(
      parseInvoiceIssueInput(form({ documentDate: "2026-02-31" })),
    ).toMatchObject({ ok: false });

    expect(
      parseInvoiceIssueInput(form({ purpose: "я".repeat(501) })),
    ).toMatchObject({ ok: false });
  });
});
