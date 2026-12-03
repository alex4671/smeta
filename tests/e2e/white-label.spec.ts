import { expect, test, type Page } from "@playwright/test";

import { businessMonthly, seedSubscription } from "./billing-helpers";
import { signUp } from "./helpers";
import { pdfText } from "./pdf-text";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function saveProfileName(page: Page, name: string): Promise<void> {
  await page.goto("/profile");
  await page.getByLabel("Название исполнителя").fill(name);
  await page.getByRole("button", { name: "Сохранить профиль" }).click();
  await expect(page.getByText("Профиль сохранён.")).toBeVisible();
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

async function setAccentColor(page: Page, color: string): Promise<void> {
  await page.locator('input[name="accentColor"]').evaluate((element, value) => {
    const input = element as HTMLInputElement;

    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, color);
}

test("Бизнес applies the brand to the client page and the PDF without the service mark", async ({
  page,
  browser,
}) => {
  const email = await signUp(page);

  seedSubscription(email, {
    planId: "business-monthly",
    amountMinor: businessMonthly.amountMinor,
  });

  await saveProfileName(page, "Бригада Ивана");

  await page.goto("/branding");
  await page.getByLabel("Название бренда").fill("СтройМастер");
  await setAccentColor(page, "#c2410c");
  await page.getByRole("button", { name: "Сохранить бренд" }).click();
  await expect(page.getByText("Настройки бренда сохранены.")).toBeVisible();

  const sharePath = await shareEstimate(page);
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  await guestPage.goto(sharePath);

  await expect(guestPage.getByText("СтройМастер").first()).toBeVisible();
  await expect(guestPage.getByText("Сделано в Смете")).toHaveCount(0);

  const borderColor = await guestPage
    .getByTestId("public-brand-card")
    .evaluate((element) => getComputedStyle(element).borderTopColor);

  expect(borderColor).toBe("rgb(194, 65, 12)");

  const pdf = await guestPage.request.get(sharePath + "/pdf");

  expect(pdf.status()).toBe(200);

  const text = await pdfText(Buffer.from(await pdf.body()));

  expect(text).toContain("СтройМастер");
  expect(text).not.toContain("Сделано в Смете");
  expect(text).not.toContain("Бригада Ивана");

  await guest.close();
});

test("a custom domain is saved as pending with honest instructions", async ({
  page,
}) => {
  const email = await signUp(page);

  seedSubscription(email, {
    planId: "business-monthly",
    amountMinor: businessMonthly.amountMinor,
  });

  await page.goto("/branding");
  await page.getByLabel("Домен").fill("master.ru");
  await page.getByRole("button", { name: "Сохранить домен" }).click();

  await expect(
    page.getByText(
      "Домен сохранён. Подтвердите владение записью TXT или файлом.",
    ),
  ).toBeVisible();
  await expect(page.getByText("Ожидает подтверждения")).toBeVisible();
  await expect(page.getByText("_smeta.master.ru")).toBeVisible();
  await expect(page.getByText(/Проверка выполняется по запросу/)).toBeVisible();
  await expect(
    page.getByText("https://master.ru/.well-known/smeta-verification.txt"),
  ).toBeVisible();
});

test("white-label is closed below the Бизнес tier", async ({ page }) => {
  await signUp(page);

  await page.goto("/branding");

  await expect(page.getByText("White-label входит в «Бизнес»")).toBeVisible();
  await expect(page.getByLabel("Домен")).toHaveCount(0);
});
