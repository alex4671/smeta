import { expect, test, type Page } from "@playwright/test";

import { inlineField, signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function createPriceItem(
  page: Page,
  name: string,
  unit: string,
  price: string,
) {
  await page.goto("/price-list/new");
  await page.getByLabel("Название", { exact: true }).fill(name);
  await page.getByLabel("Единица", { exact: true }).fill(unit);
  await page.getByLabel("Цена, ₽", { exact: true }).fill(price);
  await page.getByLabel("Себестоимость, ₽", { exact: true }).fill("100");
  await page.getByRole("button", { name: "Сохранить позицию" }).click();
  await expect(page).toHaveURL(/\/price-list$/);
}

test("builds an AI draft, edits lines and saves it as a draft estimate", async ({
  page,
}) => {
  test.setTimeout(120_000);

  await signUp(page);
  await createPriceItem(page, "Шпаклёвка стен", "м²", "300");
  await createPriceItem(page, "Покраска стен", "м²", "250");
  await createPriceItem(page, "Укладка плитки", "м²", "1500");

  await page.goto("/estimates");
  await page.getByRole("link", { name: "Собрать смету с ИИ" }).click();
  await expect(page).toHaveURL(/\/estimates\/ai$/);
  await expect(
    page.getByRole("heading", { name: "Собрать смету с ИИ" }),
  ).toBeVisible();

  await page
    .getByLabel("Опишите объект")
    .fill(
      "Ремонт квартиры 40 м²: шпаклёвка стен 40 м², покраска стен 40 м², укладка плитки 10 м².",
    );
  await page.getByRole("button", { name: "Продолжить" }).click();

  // The provider asks before it drafts.
  await expect(page.getByTestId("ai-answer-0")).toBeVisible();
  await expect(page.getByTestId("ai-answer-2")).toHaveCount(0);
  await page
    .getByTestId("ai-answer-0")
    .fill("Площадь 40 м², стены и пол в санузле.");
  await page.getByRole("button", { name: "Собрать черновик" }).click();

  // The preview is always labelled as a draft, with catalogue prices.
  await expect(page.getByTestId("ai-draft-notice")).toContainText(
    "Черновик, проверьте",
  );
  await expect(page.getByTestId("ai-preview-line")).toHaveCount(3);
  await expect(page.getByText("Шпаклёвка стен")).toBeVisible();
  await expect(page.getByText("12 000 ₽")).toBeVisible();
  await expect(page.getByText("10 000 ₽")).toBeVisible();
  await expect(page.getByText("15 000 ₽")).toBeVisible();

  // Edit one quantity and reject the third line.
  await page.getByTestId("ai-quantity-0").fill("30");
  await page
    .getByTestId("ai-preview-line")
    .nth(2)
    .getByRole("checkbox", { name: "Оставить" })
    .uncheck();

  await page.getByRole("button", { name: "Сохранить черновик" }).click();

  // The result opens as a normal editor draft, never as a sent document.
  await expect(page).toHaveURL(ESTIMATE_URL);
  await expect(page.getByTestId("estimate-status")).toHaveText("Черновик");
  await expect(
    page.getByRole("button", { name: "Название", exact: true }),
  ).toHaveCount(2);
  await expect(inlineField(page, "Название")).toHaveText("Шпаклёвка стен");
  await expect(page.getByText("19 000 ₽").first()).toBeVisible();
  await page.getByRole("button", { name: "Действия со сметой" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Собрать смету с ИИ" }),
  ).toBeVisible();

  // The saved lines are real rows and survive a reload.
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Название", exact: true }),
  ).toHaveCount(2);
  await expect(page.getByText("19 000 ₽").first()).toBeVisible();

  // The flow stays usable at 360 px: no horizontal scroll.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/estimates/ai");
  await expect(
    page.getByRole("heading", { name: "Собрать смету с ИИ" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
});

/**
 * The real recognizer needs a microphone and Chrome's speech service, so the
 * test replaces it with a stub that can succeed or fail on demand. The page
 * must append a transcript and, when the browser refuses the microphone, say
 * why instead of resetting the button silently.
 */
const FAKE_RECOGNITION = `
  class FakeRecognition {
    lang = "";
    interimResults = false;
    continuous = false;
    listeners = {};

    addEventListener(type, listener) {
      (this.listeners[type] ??= []).push(listener);
    }

    emit(type, event) {
      for (const listener of this.listeners[type] ?? []) listener(event);
    }

    start() {
      if (window.fakeVoiceMode === "error") {
        queueMicrotask(() => {
          this.emit("error", { error: "not-allowed" });
          this.emit("end", {});
        });
        return;
      }

      queueMicrotask(() => {
        this.emit("result", {
          resultIndex: 0,
          results: [
            {
              isFinal: true,
              0: { transcript: "Ремонт квартиры сорок квадратов" },
            },
          ],
        });
        this.emit("end", {});
      });
    }

    stop() {}
  }

  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
`;

test("voice input appends a transcript and explains a denied microphone", async ({
  page,
}) => {
  await signUp(page);
  await page.addInitScript(FAKE_RECOGNITION);
  await page.goto("/estimates/ai");

  const description = page.getByLabel("Опишите объект");

  await page.getByRole("button", { name: "Надиктовать" }).click();
  await expect(description).toHaveValue("Ремонт квартиры сорок квадратов");

  await page.evaluate(() => {
    (window as unknown as { fakeVoiceMode?: string }).fakeVoiceMode = "error";
  });
  await page.getByRole("button", { name: "Надиктовать" }).click();
  await expect(page.getByRole("alert")).toContainText("Разрешите микрофон");
});
