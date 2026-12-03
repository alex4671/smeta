import { describe, expect, it } from "vitest";

import {
  approvalKindLabel,
  parseApprovalSubmission,
} from "../../app/lib/estimates/approval";
import {
  buildEstimatePdfView,
  type PdfEstimateSource,
} from "../../app/lib/estimates/pdf-view";
import {
  ESTIMATE_APPROVAL_CONSENT_TEXT,
  ESTIMATE_APPROVAL_CONSENT_VERSION,
} from "../../app/lib/legal/consent-text";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.append(name, value);
  }

  return data;
}

const VALID = {
  name: "  Иван Петров ",
  phone: "+7 (900) 111-22-33",
  email: "ivan@example.com",
  comment: "  Готов начать в понедельник.  ",
  consent: "yes",
};

describe("estimate approval form", () => {
  it("normalises an approval and ignores any client-supplied consent text", () => {
    const result = parseApprovalSubmission(
      "approve",
      form({ ...VALID, consentText: "Подделка", consentVersion: "9999" }),
    );

    expect(result).toEqual({
      ok: true,
      value: {
        kind: "approved",
        name: "Иван Петров",
        phone: "+7 (900) 111-22-33",
        email: "ivan@example.com",
        comment: "Готов начать в понедельник.",
        consentText: ESTIMATE_APPROVAL_CONSENT_TEXT,
        consentVersion: ESTIMATE_APPROVAL_CONSENT_VERSION,
      },
    });
  });

  it("accepts a missing email and an empty optional comment on approval", () => {
    const result = parseApprovalSubmission(
      "approve",
      form({ ...VALID, email: " ", comment: " " }),
    );

    expect(result).toMatchObject({
      ok: true,
      value: { email: null, comment: "" },
    });
  });

  it("requires an explicit, unticked consent checkbox", () => {
    expect(parseApprovalSubmission("approve", form(VALID))).toMatchObject({
      ok: true,
    });

    for (const consent of ["", "no", "false"]) {
      expect(
        parseApprovalSubmission("approve", form({ ...VALID, consent })),
      ).toEqual({
        ok: false,
        error: "Подтвердите согласие на обработку персональных данных.",
      });
    }
  });

  it("accepts the HTML checkbox value as consent too", () => {
    expect(
      parseApprovalSubmission("approve", form({ ...VALID, consent: "on" })),
    ).toMatchObject({ ok: true });
  });

  it("rejects an empty name, a bad phone and a bad email", () => {
    expect(
      parseApprovalSubmission("approve", form({ ...VALID, name: "   " })),
    ).toEqual({ ok: false, error: "Укажите имя." });

    expect(
      parseApprovalSubmission("approve", form({ ...VALID, phone: "123" })),
    ).toEqual({
      ok: false,
      error: "Укажите телефон в формате +7 900 000-00-00.",
    });

    expect(
      parseApprovalSubmission(
        "approve",
        form({ ...VALID, email: "not-an-email" }),
      ),
    ).toEqual({
      ok: false,
      error: "Проверьте адрес электронной почты.",
    });
  });

  it("caps the name and the comment", () => {
    expect(
      parseApprovalSubmission(
        "approve",
        form({ ...VALID, name: "а".repeat(101) }),
      ),
    ).toEqual({ ok: false, error: "Имя не длиннее 100 символов." });

    expect(
      parseApprovalSubmission(
        "approve",
        form({ ...VALID, comment: "а".repeat(2001) }),
      ),
    ).toEqual({ ok: false, error: "Комментарий не длиннее 2000 символов." });
  });

  it("requires a reason to reject and a question to ask", () => {
    expect(
      parseApprovalSubmission("reject", form({ ...VALID, comment: "  " })),
    ).toEqual({ ok: false, error: "Укажите причину отклонения." });

    expect(
      parseApprovalSubmission("question", form({ ...VALID, comment: "" })),
    ).toEqual({ ok: false, error: "Напишите вопрос." });

    expect(
      parseApprovalSubmission(
        "reject",
        form({ ...VALID, comment: " Дорого " }),
      ),
    ).toMatchObject({
      ok: true,
      value: { kind: "rejected", comment: "Дорого" },
    });

    expect(
      parseApprovalSubmission(
        "question",
        form({ ...VALID, comment: " Можно скидку? " }),
      ),
    ).toMatchObject({
      ok: true,
      value: { kind: "question", comment: "Можно скидку?" },
    });
  });

  it("rejects an unknown intent instead of defaulting to approval", () => {
    expect(parseApprovalSubmission("delete", form(VALID))).toEqual({
      ok: false,
      error: "Неизвестное действие.",
    });
  });

  it("has Russian labels for the three evidence kinds", () => {
    expect(approvalKindLabel("approved")).toBe("Согласовано");
    expect(approvalKindLabel("rejected")).toBe("Отклонено");
    expect(approvalKindLabel("question")).toBe("Вопрос");
  });
});

describe("approval mark on the customer document", () => {
  const source: PdfEstimateSource = {
    title: "Ремонт квартиры",
    number: "12",
    documentDate: null,
    validUntil: null,
    clientName: null,
    clientPhone: null,
    objectName: null,
    address: null,
    note: null,
    createdAt: new Date(Date.UTC(2026, 11, 1)),
    adjustment: { kind: "none", basisPoints: 0 },
    sections: [],
  };

  it("prints Согласовано with the recorded date only for that version", () => {
    const approved = buildEstimatePdfView(
      source,
      null,
      { pro: true },
      {
        approvedAt: new Date(Date.UTC(2026, 11, 3)),
      },
    );
    const live = buildEstimatePdfView(source, null, { pro: true });

    expect(approved.approvalLabel).toBe("Согласовано 03.12.2026");
    expect(live.approvalLabel).toBeNull();
  });
});
