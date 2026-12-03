import { describe, expect, it } from "vitest";

import {
  buildFollowUpMessage,
  cleanFollowUpMessage,
  decideFollowUp,
  FOLLOW_UP_COOLDOWN_MS,
  FOLLOW_UP_MAX_REMINDERS,
  FOLLOW_UP_MESSAGE_MAX,
  followUpPhoneDigits,
  nextFollowUpAt,
  removeFollowUpLinks,
  suggestedFollowUpChannel,
  telegramFollowUpHref,
  whatsappFollowUpHref,
  type FollowUpCandidateInput,
} from "../../app/lib/sales/follow-up";

const NOW = new Date("2026-12-03T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function candidate(
  overrides: Partial<FollowUpCandidateInput> = {},
): FollowUpCandidateInput {
  return {
    status: "viewed",
    viewedAt: new Date(NOW.getTime() - 3 * DAY_MS),
    lastViewedAt: new Date(NOW.getTime() - 3 * DAY_MS),
    receivedMinor: 0,
    sentAt: [],
    dismissedAt: null,
    now: NOW,
    ...overrides,
  };
}

const MESSAGE = {
  clientName: "Иван Петров",
  estimateTitle: "Ремонт кухни",
  objectName: "Квартира на Ленина",
  amountLabel: "120 000 ₽",
  contractorName: "Бригада Петрова",
  link: "https://smeta.example/s/v2.link.signature",
};

describe("follow-up candidate selection", () => {
  it("offers a viewed estimate the customer has not acted on", () => {
    expect(decideFollowUp(candidate())).toEqual({
      eligible: true,
      reminderNumber: 1,
    });
  });

  it("numbers each reminder until the cap", () => {
    const sentAt = [1, 2].map(
      (index) => new Date(NOW.getTime() - (index + 10) * DAY_MS),
    );

    expect(decideFollowUp(candidate({ sentAt }))).toEqual({
      eligible: true,
      reminderNumber: 3,
    });
  });

  it("never offers a draft, an unseen estimate or a closed one", () => {
    expect(decideFollowUp(candidate({ status: "draft" }))).toMatchObject({
      eligible: false,
      reason: "not_viewed",
    });
    expect(
      decideFollowUp(candidate({ viewedAt: null, lastViewedAt: null })),
    ).toMatchObject({ eligible: false, reason: "not_viewed" });
    expect(decideFollowUp(candidate({ status: "approved" }))).toMatchObject({
      eligible: false,
      reason: "closed",
    });
    expect(decideFollowUp(candidate({ status: "completed" }))).toMatchObject({
      eligible: false,
      reason: "closed",
    });
    expect(decideFollowUp(candidate({ status: "archived" }))).toMatchObject({
      eligible: false,
      reason: "closed",
    });
  });

  it("does not remind about a rejected or paid estimate", () => {
    expect(decideFollowUp(candidate({ status: "rejected" }))).toMatchObject({
      eligible: false,
      reason: "rejected",
    });
    expect(decideFollowUp(candidate({ receivedMinor: 1 }))).toMatchObject({
      eligible: false,
      reason: "paid",
    });
  });

  it("waits a day after the first open", () => {
    expect(
      decideFollowUp(
        candidate({
          viewedAt: new Date(NOW.getTime() - 60 * 60 * 1000),
          lastViewedAt: new Date(NOW.getTime() - 60 * 60 * 1000),
        }),
      ),
    ).toMatchObject({ eligible: false, reason: "too_soon" });
  });

  it("enforces the weekly cooldown between reminders", () => {
    const sentAt = [new Date(NOW.getTime() - 2 * DAY_MS)];
    const decision = decideFollowUp(candidate({ sentAt }));

    expect(decision).toMatchObject({ eligible: false, reason: "cooldown" });

    if (decision.eligible) throw new Error("expected cooldown");

    expect(decision.nextEligibleAt?.getTime()).toBe(
      sentAt[0].getTime() + FOLLOW_UP_COOLDOWN_MS,
    );
  });

  it("stops after three reminders", () => {
    const sentAt = [15, 10, 5].map(
      (days) => new Date(NOW.getTime() - days * DAY_MS),
    );

    expect(sentAt.length).toBe(FOLLOW_UP_MAX_REMINDERS);
    expect(decideFollowUp(candidate({ sentAt }))).toMatchObject({
      eligible: false,
      reason: "limit",
    });
  });

  it("keeps a dismissal until the customer opens the estimate again", () => {
    const dismissedAt = new Date(NOW.getTime() - 2 * DAY_MS);

    expect(decideFollowUp(candidate({ dismissedAt }))).toMatchObject({
      eligible: false,
      reason: "dismissed",
    });

    // A new view after the dismissal is a fresh reason to offer a follow-up.
    expect(
      decideFollowUp(
        candidate({
          dismissedAt,
          lastViewedAt: new Date(NOW.getTime() - DAY_MS),
        }),
      ),
    ).toMatchObject({ eligible: true });
  });

  it("reports the next possible reminder after the last sent one", () => {
    const last = new Date(NOW.getTime() - DAY_MS);

    expect(nextFollowUpAt([last])?.getTime()).toBe(
      last.getTime() + FOLLOW_UP_COOLDOWN_MS,
    );
    expect(nextFollowUpAt([])).toBeNull();
  });
});

describe("follow-up message", () => {
  it("names the client, object, amount and link without inventing facts", () => {
    const message = buildFollowUpMessage(MESSAGE);

    expect(message).toContain("Здравствуйте, Иван Петров!");
    expect(message).toContain("Ремонт кухни");
    expect(message).toContain("Квартира на Ленина");
    expect(message).toContain("120 000 ₽");
    expect(message).toContain(MESSAGE.link);
    expect(message).toContain("Бригада Петрова");
    expect(message).not.toMatch(/скидк|акци|только сегодня|последний шанс/iu);
  });

  it("still reads well without a name, object or link", () => {
    const message = buildFollowUpMessage({
      clientName: null,
      estimateTitle: "Ремонт кухни",
      objectName: null,
      amountLabel: "10 000 ₽",
      contractorName: null,
      link: null,
    });

    expect(message.startsWith("Здравствуйте!")).toBe(true);
    expect(message).toContain("напишите");
    expect(message).not.toContain("https://");
    expect(message).not.toContain("С уважением");
  });

  it("caps the text and normalises model whitespace", () => {
    const long = "а".repeat(FOLLOW_UP_MESSAGE_MAX + 200);

    expect(cleanFollowUpMessage(long).length).toBe(FOLLOW_UP_MESSAGE_MAX);
    expect(cleanFollowUpMessage("  одно\n\n\n\nдва  ")).toBe("одно\n\nдва");
  });

  it("removes a model-invented link before the server appends the real one", () => {
    expect(
      removeFollowUpLinks(
        "Откройте https://fake.example/smetа и напишите. Спасибо!",
      ),
    ).toBe("Откройте и напишите. Спасибо!");
  });
});

describe("follow-up channels", () => {
  it("normalises a Russian phone into wa.me digits", () => {
    expect(followUpPhoneDigits("8 (900) 111-22-33")).toBe("79001112233");
    expect(followUpPhoneDigits("+7 900 111-22-33")).toBe("79001112233");
    expect(followUpPhoneDigits("9001112233")).toBe("79001112233");
    expect(followUpPhoneDigits("123")).toBeNull();
    expect(followUpPhoneDigits(null)).toBeNull();
  });

  it("suggests WhatsApp only when there is a usable phone", () => {
    expect(suggestedFollowUpChannel("+7 900 111-22-33")).toBe("whatsapp");
    expect(suggestedFollowUpChannel(null)).toBe("copy");
  });

  it("builds messenger links from the prepared message", () => {
    const whatsapp = whatsappFollowUpHref("+7 900 111-22-33", "Здравствуйте!");

    expect(whatsapp).toContain("https://wa.me/79001112233?text=");
    expect(whatsapp).toContain(encodeURIComponent("Здравствуйте!"));

    const telegram = telegramFollowUpHref("Здравствуйте!", MESSAGE.link);

    expect(telegram).toContain("https://t.me/share/url?");
    expect(telegram).toContain(encodeURIComponent(MESSAGE.link));
    expect(telegramFollowUpHref("Здравствуйте!", null)).toBeNull();
  });
});
