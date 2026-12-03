import { describe, expect, it } from "vitest";

import {
  buildContractSnapshot,
  buildContractSubject,
  canSignContract,
  canTerminateContract,
  contractHashShort,
  contractPdfFilename,
  contractSignatureMethodLabel,
  contractStatusLabel,
  formatContractNumber,
  nextContractSequence,
  parseContractEmail,
  parseContractSignature,
  parseContractSnapshot,
  parseContractTermination,
  readContractStatus,
  type ContractSnapshot,
} from "../../app/lib/contracts/contract";
import {
  contractCodeMatches,
  hashContractCode,
  hashContractSignature,
  hashContractSnapshot,
} from "../../app/lib/contracts/contract-hash.server";
import { buildContractPdfView } from "../../app/lib/contracts/contract-pdf-view";
import type { PdfEstimateSource } from "../../app/lib/estimates/pdf-view";

const DAY = new Date("2026-12-03T10:00:00.000Z");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

function source(overrides: Partial<PdfEstimateSource> = {}): PdfEstimateSource {
  return {
    title: "Ремонт кухни",
    number: "12/2026",
    documentDate: new Date("2026-12-01T00:00:00.000Z"),
    validUntil: null,
    clientName: "Иван Петров",
    clientPhone: "+7 900 111-22-33",
    objectName: "Квартира",
    address: "ул. Ленина, 1",
    note: null,
    createdAt: new Date("2026-11-20T00:00:00.000Z"),
    adjustment: { kind: "none", basisPoints: 0 },
    activeVariant: "standard",
    sections: [
      {
        title: "Работы",
        items: [
          {
            name: "Поклейка обоев",
            unit: "м²",
            quantityMilli: 10_000,
            unitPriceMinor: 100_000,
            kind: "work",
            clientVisible: true,
            variantGroup: null,
          },
        ],
      },
    ],
    ...overrides,
  };
}

const profile = {
  displayName: "Бригада Ивана",
  phone: "+7 900 111-22-33",
  email: "brigada@example.com",
  address: "г. Москва",
  logoDataUrl: null,
  legalName: "ИП Иванов Иван Иванович",
  inn: "7701234567",
  ogrn: "321770000000001",
  bankName: "Т-Банк",
  bankAccount: "40802810000000000001",
  bankBik: "044525974",
  bankCorrAccount: "30101810145250000974",
  termsIncluded: "Работы и материалы по смете.",
  termsExcluded: null,
  termsDates: "30 рабочих дней.",
  termsPayment: "Аванс 50%, остаток после приёмки.",
  termsWarranty: "12 месяцев.",
  termsForceMajeure: null,
  signatureDataUrl: "data:image/png;base64,AAAA",
  stampDataUrl: null,
};

function built(): ContractSnapshot {
  const result = buildContractSnapshot({
    document: source(),
    profile,
    revisionNumber: 2,
    number: "ДГ-2026-0001",
    documentDate: new Date("2026-12-03T00:00:00.000Z"),
    capturedAt: DAY,
  });

  if (!result.ok) throw new Error("snapshot not built");

  return result.snapshot;
}

describe("contract numbering and statuses", () => {
  it("numbers per owner and document year", () => {
    expect(formatContractNumber(1, DAY)).toBe("ДГ-2026-0001");
    expect(
      nextContractSequence(
        ["ДГ-2026-0001", "ДГ-2026-0007", "ДГ-2025-0099", "свободный текст"],
        DAY,
      ),
    ).toBe(8);
    expect(nextContractSequence([], DAY)).toBe(1);
  });

  it("labels the three statuses and allows the right actions", () => {
    expect(readContractStatus("signed")).toBe("signed");
    expect(readContractStatus("unknown")).toBe("issued");
    expect(contractStatusLabel("issued")).toBe("Ожидает подписи");
    expect(contractStatusLabel("signed")).toBe("Подписан");
    expect(contractStatusLabel("terminated")).toBe("Расторгнут");
    expect(canSignContract("issued")).toBe(true);
    expect(canSignContract("signed")).toBe(false);
    expect(canTerminateContract("signed")).toBe(true);
    expect(canTerminateContract("terminated")).toBe(false);
  });

  it("labels signature methods without inventing one", () => {
    expect(contractSignatureMethodLabel("click")).toBe("Подтверждение кликом");
    expect(contractSignatureMethodLabel("otp")).toBe("Код на email");
    expect(contractSignatureMethodLabel(null)).toBe("Не указан");
    expect(contractHashShort("a".repeat(64))).toBe("a".repeat(16) + "…");
  });
});

describe("contract snapshot", () => {
  it("copies parties, amount, sections and terms from the revision", () => {
    const snapshot = built();

    expect(snapshot).toMatchObject({
      schemaVersion: 1,
      number: "ДГ-2026-0001",
      subject: "Выполнение работ по смете № 12/2026 «Ремонт кухни»",
      seller: {
        name: "Бригада Ивана",
        signatureDataUrl: "data:image/png;base64,AAAA",
      },
      buyer: { name: "Иван Петров", phone: "+7 900 111-22-33" },
      estimate: {
        title: "Ремонт кухни",
        number: "12/2026",
        variant: "standard",
        revisionNumber: 2,
      },
      amountMinor: 1_000_000,
      sections: [{ title: "Работы", totalMinor: 1_000_000 }],
    });
    expect(snapshot.terms).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "termsPayment",
          text: "Аванс 50%, остаток после приёмки.",
        }),
        expect.objectContaining({
          field: "termsWarranty",
          text: "12 месяцев.",
        }),
      ]),
    );
    expect(snapshot.seller.requisites).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "inn", value: "7701234567" }),
      ]),
    );
    expect(parseContractSnapshot(JSON.stringify(snapshot))).toEqual(snapshot);
    expect(parseContractSnapshot("{")).toBeNull();
  });

  it("refuses a contract without both parties", () => {
    expect(
      buildContractSnapshot({
        document: source({ clientName: null }),
        profile,
        revisionNumber: 1,
        number: "ДГ-2026-0001",
        documentDate: DAY,
        capturedAt: DAY,
      }),
    ).toEqual({ ok: false, reason: "missing_buyer" });

    expect(
      buildContractSnapshot({
        document: source(),
        profile: null,
        revisionNumber: 1,
        number: "ДГ-2026-0001",
        documentDate: DAY,
        capturedAt: DAY,
      }),
    ).toEqual({ ok: false, reason: "missing_seller" });
  });

  it("builds a subject with and without a document number", () => {
    expect(buildContractSubject({ title: "Кухня", number: "12/2026" })).toBe(
      "Выполнение работ по смете № 12/2026 «Кухня»",
    );
    expect(buildContractSubject({ title: "Кухня", number: null })).toBe(
      "Выполнение работ по смете «Кухня»",
    );
  });
});

describe("contract hashing", () => {
  it("hashes the exact serialized snapshot deterministically", () => {
    const serialized = JSON.stringify(built());
    const first = hashContractSnapshot(serialized);

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(hashContractSnapshot(serialized)).toBe(first);
    expect(hashContractSnapshot(serialized + " ")).not.toBe(first);
  });

  it("binds the signature hash to the document and every evidence field", () => {
    const evidence = {
      documentHash: "a".repeat(64),
      method: "otp",
      name: "Иван Петров",
      phone: "+7 900 111-22-33",
      email: "ivan@example.com",
      signedAt: DAY.toISOString(),
      ipAddress: "203.0.113.10",
      userAgent: "Mozilla/5.0 Test",
    };

    expect(hashContractSignature(evidence)).toMatch(/^[0-9a-f]{64}$/);
    expect(
      hashContractSignature({ ...evidence, documentHash: "b".repeat(64) }),
    ).not.toBe(hashContractSignature(evidence));
    expect(
      hashContractSignature({ ...evidence, ipAddress: "203.0.113.11" }),
    ).not.toBe(hashContractSignature(evidence));
  });

  it("stores only an HMAC of the one-time code", () => {
    const hash = hashContractCode("contract-1", "123456");

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("123456");
    expect(contractCodeMatches("contract-1", "123456", hash)).toBe(true);
    expect(contractCodeMatches("contract-1", "654321", hash)).toBe(false);
    expect(contractCodeMatches("contract-2", "123456", hash)).toBe(false);
  });
});

describe("signature and termination forms", () => {
  it("accepts a conscious click with consent", () => {
    const parsed = parseContractSignature(
      form({
        name: "Мария Иванова",
        phone: "+7 900 222-33-44",
        email: "",
        consent: "yes",
      }),
      "click",
    );

    expect(parsed).toMatchObject({
      ok: true,
      value: {
        method: "click",
        name: "Мария Иванова",
        email: null,
        code: null,
      },
    });
  });

  it("requires an email and a six-digit code for OTP", () => {
    expect(
      parseContractSignature(
        form({
          name: "Мария",
          phone: "+7 900 222-33-44",
          email: "",
          code: "123456",
          consent: "yes",
        }),
        "otp",
      ),
    ).toMatchObject({ ok: false });

    expect(
      parseContractSignature(
        form({
          name: "Мария",
          phone: "+7 900 222-33-44",
          email: "maria@example.com",
          code: "12345",
          consent: "yes",
        }),
        "otp",
      ),
    ).toMatchObject({ ok: false });

    expect(
      parseContractSignature(
        form({
          name: "Мария",
          phone: "+7 900 222-33-44",
          email: "maria@example.com",
          code: "123456",
          consent: "yes",
        }),
        "otp",
      ),
    ).toMatchObject({ ok: true, value: { method: "otp", code: "123456" } });
  });

  it("refuses a missing phone, a malformed email and unchecked consent", () => {
    expect(
      parseContractSignature(
        form({ name: "Мария", phone: "123", email: "", consent: "yes" }),
        "click",
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseContractSignature(
        form({
          name: "Мария",
          phone: "+7 900 222-33-44",
          email: "не-адрес",
          consent: "yes",
        }),
        "click",
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseContractSignature(
        form({
          name: "Мария",
          phone: "+7 900 222-33-44",
          email: "",
        }),
        "click",
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseContractSignature(
        form({
          name: "Мария",
          phone: "+7 900 222-33-44",
          email: "",
          consent: "yes",
        }),
        "fax",
      ),
    ).toMatchObject({ ok: false });
  });

  it("requires a valid email before a code is sent", () => {
    expect(parseContractEmail(form({ email: "maria@example.com" }))).toEqual({
      ok: true,
      value: { email: "maria@example.com" },
    });
    expect(parseContractEmail(form({ email: "" }))).toMatchObject({
      ok: false,
    });
  });

  it("requires a reason to terminate and bounds it", () => {
    expect(parseContractTermination(form({ reason: "" }))).toMatchObject({
      ok: false,
    });
    expect(
      parseContractTermination(form({ reason: "Заказчик отказался" })),
    ).toEqual({ ok: true, value: { reason: "Заказчик отказался" } });
    expect(
      parseContractTermination(form({ reason: "я".repeat(1001) })),
    ).toMatchObject({ ok: false });
  });
});

function row(overrides: Record<string, unknown> = {}) {
  const snapshot = built();

  return {
    number: "ДГ-2026-0001",
    documentDate: new Date("2026-12-03T00:00:00.000Z"),
    status: "issued",
    contentHash: hashContractSnapshot(JSON.stringify(snapshot)),
    snapshot: JSON.stringify(snapshot),
    signerName: null,
    signerPhone: null,
    signerEmail: null,
    signatureMethod: null,
    signedAt: null,
    signatureIp: null,
    signatureUserAgent: null,
    consentVersion: null,
    signatureHash: null,
    terminatedAt: null,
    terminationReason: null,
    ...overrides,
  };
}

describe("contract PDF view", () => {
  it("renders an unsigned contract with parties, terms and the hash", () => {
    const pdfSource = row();
    const view = buildContractPdfView(pdfSource, null);

    expect(view).toMatchObject({
      number: "ДГ-2026-0001",
      documentDateLabel: "03.12.2026",
      statusLabel: "Ожидает подписи",
      amountLabel: "10 000 ₽",
      buyer: { name: "Иван Петров" },
      seller: { name: "Бригада Ивана" },
      signature: null,
      termination: null,
    });
    expect(view?.terms.length).toBeGreaterThan(0);
    expect(view?.contentHash).toBe(pdfSource.contentHash);
  });

  it("adds the signature evidence and the termination without rewriting it", () => {
    const signed = buildContractPdfView(
      row({
        status: "signed",
        signerName: "Мария Иванова",
        signerPhone: "+7 900 222-33-44",
        signerEmail: "maria@example.com",
        signatureMethod: "otp",
        signedAt: DAY,
        signatureIp: "203.0.113.10",
        signatureUserAgent: "Mozilla/5.0 Test",
        consentVersion: "2026-12-03",
        signatureHash: "c".repeat(64),
      }),
      null,
    );

    expect(signed?.signature).toMatchObject({
      name: "Мария Иванова",
      methodLabel: "Код на email",
      signedAtLabel: "03.12.2026, 10:00 UTC",
      ipAddress: "203.0.113.10",
    });

    const terminated = buildContractPdfView(
      row({
        status: "terminated",
        signerName: "Мария Иванова",
        signerPhone: "+7 900 222-33-44",
        signatureMethod: "click",
        signedAt: DAY,
        signatureHash: "c".repeat(64),
        terminatedAt: new Date("2026-12-04T09:00:00.000Z"),
        terminationReason: "Передумали",
      }),
      null,
    );

    expect(terminated?.termination).toEqual({
      terminatedAtLabel: "04.12.2026, 09:00 UTC",
      reason: "Передумали",
    });
    expect(terminated?.signature?.name).toBe("Мария Иванова");
  });

  it("carries the white-label brand into the PDF view", () => {
    const brand = {
      name: "Моя бригада",
      logo: "data:image/png;base64,AAAA",
      accentColor: "#123456",
    };
    const view = buildContractPdfView(row(), null, { pro: true }, brand);

    expect(view?.brand).toEqual(brand);
  });

  it("names the downloadable file after the number and date", () => {
    expect(
      contractPdfFilename({
        number: "ДГ-2026-0001",
        documentDate: new Date("2026-12-03T00:00:00.000Z"),
      }),
    ).toBe("Договор-ДГ-2026-0001-2026-12-03.pdf");
  });
});
