import { expect, test, type Page } from "@playwright/test";

import { seedSubscription } from "./billing-helpers";
import { signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;
const LOGO =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function saveProfileWithLogo(page: Page): Promise<void> {
  await page.goto("/profile");
  await page.getByLabel("Название исполнителя").fill("Бригада Ивана");
  await page.getByRole("button", { name: "Сохранить профиль" }).click();
  await expect(page.getByText("Профиль сохранён.")).toBeVisible();

  await page.locator("#logo-file").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: Buffer.from(LOGO, "base64"),
  });
  await page.getByRole("button", { name: "Загрузить логотип" }).click();
  await expect(page.getByText("Логотип сохранён.")).toBeVisible();
}

async function shareEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });

  await expect(shareInput).toBeVisible();

  return new URL(await shareInput.inputValue()).pathname;
}

test("a free document carries the service attribution and no logo", async ({
  page,
  browser,
}) => {
  await signUp(page);
  await saveProfileWithLogo(page);

  // The upload is kept, but the profile says where it will appear.
  await expect(page.getByText(/на платном тарифе/)).toBeVisible();

  const sharePath = await shareEstimate(page);
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  await guestPage.goto(sharePath);

  await expect(guestPage.getByText("Сделано в Смете")).toBeVisible();
  await expect(guestPage.getByAltText("Логотип исполнителя")).toHaveCount(0);
  await expect(guestPage.getByText("Бригада Ивана").first()).toBeVisible();

  await guest.close();
});

test("a Pro document is clean and shows the contractor logo", async ({
  page,
  browser,
}) => {
  const email = await signUp(page);

  seedSubscription(email);
  await saveProfileWithLogo(page);

  const sharePath = await shareEstimate(page);
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  await guestPage.goto(sharePath);

  await expect(guestPage.getByText("Сделано в Смете")).toHaveCount(0);
  await expect(guestPage.getByAltText("Логотип исполнителя")).toBeVisible();

  await guest.close();
});
