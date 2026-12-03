import { describe, expect, it } from "vitest";

import {
  isSpamTrapFilled,
  parseLeadInput,
  parsePageSettings,
  parseReviewInput,
} from "../../app/lib/brigade/inputs";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

describe("lead form input", () => {
  it("accepts a name, a phone and an optional message", () => {
    expect(
      parseLeadInput(
        form({
          name: "  Мария  ",
          phone: "+7 900 111-22-33",
          message: "  Нужен ремонт кухни  ",
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        name: "Мария",
        phone: "+7 900 111-22-33",
        message: "Нужен ремонт кухни",
        source: "brigade-page",
      },
    });
  });

  it("rejects a missing name, a bad phone and an overlong message", () => {
    expect(
      parseLeadInput(form({ name: " ", phone: "+7 900 111-22-33" })),
    ).toMatchObject({ ok: false });
    expect(parseLeadInput(form({ name: "Мария", phone: "123" }))).toMatchObject(
      { ok: false },
    );
    expect(
      parseLeadInput(
        form({
          name: "Мария",
          phone: "+7 900 111-22-33",
          message: "x".repeat(2001),
        }),
      ),
    ).toMatchObject({ ok: false });
  });

  it("detects the hidden spam trap", () => {
    expect(isSpamTrapFilled(form({ website: "" }))).toBe(false);
    expect(isSpamTrapFilled(form({}))).toBe(false);
    expect(isSpamTrapFilled(form({ website: "https://spam.example" }))).toBe(
      true,
    );
  });
});

describe("review form input", () => {
  it("accepts an author and a text", () => {
    expect(
      parseReviewInput(
        form({ authorName: " Анна ", text: " Отличная работа " }),
      ),
    ).toEqual({
      ok: true,
      value: { authorName: "Анна", text: "Отличная работа" },
    });
  });

  it("requires both fields and bounds the text", () => {
    expect(
      parseReviewInput(form({ authorName: "", text: "Текст" })),
    ).toMatchObject({ ok: false });
    expect(
      parseReviewInput(form({ authorName: "Анна", text: " " })),
    ).toMatchObject({ ok: false });
    expect(
      parseReviewInput(form({ authorName: "Анна", text: "x".repeat(2001) })),
    ).toMatchObject({ ok: false });
  });
});

describe("page settings input", () => {
  it("reads the enable switch, section switches and contact choices", () => {
    expect(
      parsePageSettings(
        form({
          slug: "  Remont-Kuhni ",
          description: "  Ремонт под ключ  ",
          enabled: "1",
          showPrices: "1",
          showPortfolio: "1",
          showContacts: "1",
          showPhone: "1",
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        slug: "remont-kuhni",
        description: "Ремонт под ключ",
        enabled: true,
        showPrices: true,
        showPortfolio: true,
        showReviews: false,
        showContacts: true,
        showLeadForm: false,
        showPhone: true,
        showEmail: false,
        showAddress: false,
      },
    });
  });

  it("refuses an invalid slug and an overlong description", () => {
    expect(
      parsePageSettings(form({ slug: "api", description: "" })),
    ).toMatchObject({ ok: false });
    expect(
      parsePageSettings(
        form({ slug: "remont", description: "x".repeat(1001) }),
      ),
    ).toMatchObject({ ok: false });
  });
});
