import { expect, test, type Page } from "@playwright/test";

import { fillInlineField, inlineField, openTab } from "./helpers";
import { signUpOnPlan } from "./plan-helpers";
import { pdfText } from "./pdf-text";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function createEstimateWithContent(page: Page): Promise<string> {
  await page.goto("/profile");
  await page.getByLabel("Название исполнителя").fill("Бригада Ивана");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 900 111-22-33");
  await page.getByRole("button", { name: "Сохранить профиль" }).click();
  await expect(page.getByText("Профиль сохранён.")).toBeVisible();

  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page
    .getByLabel("Название сметы", { exact: true })
    .fill("Ремонт квартиры");
  await page.getByLabel("Заказчик", { exact: true }).fill("Иван Петров");
  await page
    .getByLabel("Примечание", { exact: true })
    .fill("Цены действительны две недели.");

  const metaSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Примечание", { exact: true }).blur();
  await metaSaved;
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(inlineField(page, "Раздел")).toHaveText("Работы");

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  const nameSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Название", "Поклейка обоев");
  await nameSaved;
  const unitSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Единица", "м²");
  await unitSaved;
  const quantitySaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Количество", "12,5");
  await quantitySaved;
  const itemSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", "1000");
  await itemSaved;
  await expect(page.getByText("12 500 ₽").first()).toBeVisible();

  return estimateUrl;
}

test("a customer approves without an account and the owner sees the status and proof", async ({
  page,
  browser,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  await createEstimateWithContent(page);

  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });

  await expect(shareInput).toBeVisible();

  const shareUrl = await shareInput.inputValue();
  const sharePath = new URL(shareUrl).pathname;

  // The customer has no account and no cookies from the owner's session.
  const guest = await browser.newContext();
  await guest.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.80" });

  const guestPage = await guest.newPage();

  await guestPage.setViewportSize({ width: 390, height: 844 });

  const open = await guestPage.goto(sharePath);

  expect(open?.status()).toBe(200);
  await expect(
    guestPage.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();

  await guestPage.getByRole("button", { name: "Согласовать смету" }).click();

  const dialog = guestPage.getByRole("dialog");

  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Согласование сметы")).toBeVisible();

  await dialog.getByLabel("Имя", { exact: true }).fill("Мария Иванова");
  await dialog.getByLabel("Телефон", { exact: true }).fill("+7 900 222-33-44");
  await dialog
    .getByLabel("Электронная почта", { exact: true })
    .fill("maria@example.com");
  await dialog
    .getByLabel("Комментарий", { exact: true })
    .fill("Согласна, начинайте в понедельник.");
  await dialog.locator('input[name="consent"]').check();
  await dialog
    .getByRole("button", { name: "Согласовать", exact: true })
    .click();

  await expect(guestPage.getByTestId("public-approval-status")).toContainText(
    "Смета согласована",
  );
  await expect(
    guestPage.getByText(/Согласовано \d{2}\.\d{2}\.\d{4} · версия 1/),
  ).toBeVisible();

  // The customer's PDF for the approved version carries the stamp.
  const pdf = await guestPage.request.get(sharePath + "/pdf");

  expect(pdf.status()).toBe(200);
  expect(await pdfText(await pdf.body())).toContain("Согласовано");

  // The owner sees the new phase and the recorded evidence after a reload.
  await page.reload();
  await expect(page.getByTestId("estimate-status")).toHaveText("Согласована");
  await openTab(page, "Согласование");

  const proof = page.getByTestId("estimate-approval-proof");

  await expect(proof).toBeVisible();
  await expect(
    proof.getByText("Мария Иванова · +7 900 222-33-44"),
  ).toBeVisible();
  await expect(
    proof.getByText("Согласна, начинайте в понедельник."),
  ).toBeVisible();
  await expect(proof.getByText("Версия 1")).toBeVisible();
  await expect(proof.getByText("IP: 203.0.113.80")).toBeVisible();
  await expect(proof.getByText(/User-Agent:/)).toBeVisible();

  // A repeat from the customer does not create a second proof row.
  await guestPage.goto(sharePath);
  await expect(
    guestPage.getByRole("button", { name: "Согласовать смету" }),
  ).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("estimate-approval-proof")).toHaveCount(1);

  await guest.close();
});
