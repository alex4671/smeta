import { expect, test, type Page } from "@playwright/test";

import { inlineField, openTab } from "./helpers";
import { signUpOnPlan } from "./plan-helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;
const PHOTO_CARD = /^\/photos\/([0-9a-f-]{36})$/;

// A real 1x1 PNG: the server checks the byte signature, and the browser can
// paint it, so a broken-image element never stands in for a served photo.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
  "base64",
);

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function createEstimateWithSection(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page.getByLabel("Название сметы", { exact: true }).fill("Фотоотчёт");
  const metaSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Название сметы", { exact: true }).blur();
  await metaSaved;

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Санузел");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(inlineField(page, "Раздел")).toHaveText("Санузел");

  return estimateUrl;
}

async function uploadPhoto(
  page: Page,
  estimateUrl: string,
  options: { kind: string; visible: boolean; name: string },
) {
  const form = page.getByTestId("photo-upload");

  await form
    .locator('input[type="file"]')
    .setInputFiles({ name: options.name, mimeType: "image/png", buffer: PNG });
  await form.getByLabel("Тип фото").click();
  await page.getByRole("option", { name: options.kind, exact: true }).click();

  const visible = form.getByLabel("Видно клиенту");

  if (options.visible) await visible.check();
  else await visible.uncheck();

  const saved = waitForSave(page, estimateUrl);
  await form.getByRole("button", { name: "Загрузить фото" }).click();
  await saved;
}

test("an uploaded photo reaches the client only when it is visible", async ({
  page,
  browser,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  const estimateUrl = await createEstimateWithSection(page);

  await openTab(page, "Работы");
  await uploadPhoto(page, estimateUrl, {
    kind: "После",
    visible: true,
    name: "after.png",
  });
  await expect(page.getByTestId("photo-card")).toHaveCount(1);

  await uploadPhoto(page, estimateUrl, {
    kind: "Скрытые работы",
    visible: false,
    name: "hidden.png",
  });
  await expect(page.getByTestId("photo-card")).toHaveCount(2);
  await expect(
    page.locator('[data-testid="photo-card"][data-visible="0"]'),
  ).toHaveCount(1);

  const hiddenSrc = await page
    .locator('[data-testid="photo-card"][data-visible="0"] img')
    .getAttribute("src");
  const hiddenId = hiddenSrc?.match(PHOTO_CARD)?.[1];

  expect(hiddenId).toBeTruthy();

  await openTab(page, "Смета");
  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });
  await expect(shareInput).toBeVisible();

  const sharePath = new URL(await shareInput.inputValue()).pathname;
  const token = sharePath.split("/")[2];

  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  await guestPage.setViewportSize({ width: 375, height: 812 });

  const response = await guestPage.goto(sharePath);

  expect(response?.status()).toBe(200);

  await expect(
    guestPage.getByRole("heading", { name: "Фотоотчёт" }),
  ).toBeVisible();
  await expect(guestPage.getByText("Фотографии")).toBeVisible();
  await expect(guestPage.getByTestId("public-photo")).toHaveCount(1);
  await expect(guestPage.getByText("После")).toBeVisible();
  await expect(guestPage.getByText("Скрытые работы")).toHaveCount(0);

  const overflow = await guestPage.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);

  // A hidden photo answers exactly like one that never existed.
  const hiddenRequest = await guestPage.request.get(
    sharePath + "/photos/" + hiddenId,
  );

  expect(hiddenRequest.status()).toBe(404);

  // The owner can publish it later; the same token then serves it.
  await openTab(page, "Работы");
  await page
    .locator('[data-testid="photo-card"][data-visible="0"]')
    .getByTestId("photo-toggle")
    .click();
  await expect(
    page.locator('[data-testid="photo-card"][data-visible="1"]'),
  ).toHaveCount(2);

  await guestPage.reload();
  await expect(guestPage.getByTestId("public-photo")).toHaveCount(2);

  const published = await guestPage.request.get(
    sharePath + "/photos/" + hiddenId,
  );

  expect(published.status()).toBe(200);
  expect(published.headers()["content-type"]).toBe("image/png");
  expect(published.headers()["x-robots-tag"]).toBe("noindex, nofollow");

  void token;

  await guest.close();
});
