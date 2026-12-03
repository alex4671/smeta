import { describe, expect, it } from "vitest";

import {
  PORTAL_MESSAGE_BODY_MAX,
  PORTAL_MESSAGE_NAME_MAX,
  parseOwnerPortalReply,
  parsePortalMessageSubmission,
  portalMessageAuthorLabel,
  readPortalMessageAuthor,
  readPortalRequestId,
} from "../../app/lib/portal/messages";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.append(name, value);
  }

  return data;
}

const REQUEST_ID = "01234567-89ab-cdef-0123-456789abcdef";

function valid(overrides: Record<string, string> = {}) {
  return form({
    name: "Иван Петров",
    body: "Можно начать в понедельник?",
    consent: "yes",
    requestId: REQUEST_ID,
    ...overrides,
  });
}

describe("portal message parsing", () => {
  it("accepts a named message with explicit consent", () => {
    const parsed = parsePortalMessageSubmission(valid());

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.value).toMatchObject({
      name: "Иван Петров",
      body: "Можно начать в понедельник?",
      requestId: REQUEST_ID,
    });
    expect(parsed.value.consentText.length).toBeGreaterThan(0);
    expect(parsed.value.consentVersion.length).toBeGreaterThan(0);
  });

  it("requires a name, a body and a checked consent box", () => {
    expect(parsePortalMessageSubmission(valid({ name: " " }))).toMatchObject({
      ok: false,
      error: "Укажите имя.",
    });
    expect(parsePortalMessageSubmission(valid({ body: " " }))).toMatchObject({
      ok: false,
      error: "Напишите сообщение.",
    });
    expect(parsePortalMessageSubmission(valid({ consent: "" }))).toMatchObject({
      ok: false,
    });
  });

  it("bounds the name and the body after trimming", () => {
    expect(
      parsePortalMessageSubmission(
        valid({ name: "а".repeat(PORTAL_MESSAGE_NAME_MAX + 1) }),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parsePortalMessageSubmission(
        valid({ body: "б".repeat(PORTAL_MESSAGE_BODY_MAX + 1) }),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parsePortalMessageSubmission(
        valid({ body: "  " + "в".repeat(PORTAL_MESSAGE_BODY_MAX - 1) + "  " }),
      ),
    ).toMatchObject({ ok: true });
  });

  it("drops a malformed request id instead of storing it", () => {
    expect(readPortalRequestId(form({ requestId: "not-a-uuid" }))).toBeNull();
    expect(
      readPortalRequestId(form({ requestId: REQUEST_ID.toUpperCase() })),
    ).toBe(REQUEST_ID);

    const parsed = parsePortalMessageSubmission(valid({ requestId: "x" }));

    expect(parsed.ok && parsed.value.requestId).toBeNull();
  });

  it("lets the owner reply without a name or consent", () => {
    expect(parseOwnerPortalReply(form({ body: "Да, в 9:00." }))).toMatchObject({
      ok: true,
      value: { body: "Да, в 9:00." },
    });
    expect(parseOwnerPortalReply(form({ body: " " }))).toMatchObject({
      ok: false,
      error: "Напишите ответ.",
    });
  });

  it("reads an unknown author as the customer, never the owner", () => {
    expect(readPortalMessageAuthor("owner")).toBe("owner");
    expect(readPortalMessageAuthor("customer")).toBe("customer");
    expect(readPortalMessageAuthor("admin")).toBe("customer");
    expect(readPortalMessageAuthor(null)).toBe("customer");
    expect(portalMessageAuthorLabel("owner")).toBe("Исполнитель");
    expect(portalMessageAuthorLabel("customer")).toBe("Заказчик");
  });
});
