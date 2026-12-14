import { expect, test, type Page } from "@playwright/test";

import { fillInlineField, openTab } from "./helpers";
import { signUpOnPlan } from "./plan-helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

// A real 1x1 PNG; the upload boundary checks the byte signature.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
  "base64",
);

function waitForPost(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

function waitForAction(page: Page, estimateUrl: string, intent: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes(intent) &&
      response.status() < 500,
  );
}

async function createPortalEstimate(page: Page): Promise<string> {
  await page.goto("/profile");
  await page.getByLabel("Название исполнителя").fill("Бригада Ивана");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 900 111-22-33");
  await page.getByRole("button", { name: "Сохранить профиль" }).click();
  await expect(page.getByText("Профиль сохранён.")).toBeVisible();

  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page.getByLabel("Название сметы", { exact: true }).fill("Ремонт кухни");
  await page.getByLabel("Заказчик", { exact: true }).fill("Иван Петров");
  const metaSaved = waitForAction(page, estimateUrl, "save-meta");
  await page.getByLabel("Название сметы", { exact: true }).blur();
  await metaSaved;

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  const sectionAdded = waitForAction(page, estimateUrl, "add-section");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await sectionAdded;

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  const nameSaved = waitForAction(page, estimateUrl, "save-item");
  await fillInlineField(page, "Название", "Поклейка обоев");
  await nameSaved;
  const unitSaved = waitForAction(page, estimateUrl, "save-item");
  await fillInlineField(page, "Единица", "м²");
  await unitSaved;
  const quantitySaved = waitForAction(page, estimateUrl, "save-item");
  await fillInlineField(page, "Количество", "12,5");
  await quantitySaved;
  const itemSaved = waitForAction(page, estimateUrl, "save-item");
  await fillInlineField(page, "Цена, ₽", "1000");
  await itemSaved;

  // One visible photo and one payment stage make the portal's other sections
  // part of the same client visit rather than separate smoke tests.
  await openTab(page, "Работы");
  const photoForm = page.getByTestId("photo-upload");

  await photoForm
    .locator('input[type="file"]')
    .setInputFiles({ name: "after.png", mimeType: "image/png", buffer: PNG });
  await photoForm.getByLabel("Тип фото").click();
  await page.getByRole("option", { name: "После", exact: true }).click();
  await photoForm.getByLabel("Видно клиенту").check();
  const photoSaved = waitForPost(page, estimateUrl);
  await photoForm.getByRole("button", { name: "Загрузить фото" }).click();
  await photoSaved;

  await openTab(page, "Деньги");
  await page.getByTestId("payments-panel").scrollIntoViewIfNeeded();
  await page.getByLabel("Вид этапа", { exact: true }).selectOption("advance");
  await page.getByLabel("Сумма этапа", { exact: true }).fill("5000");
  await page
    .getByLabel("Дата ожидания этапа", { exact: true })
    .fill("2030-01-01");
  const milestoneAdded = waitForAction(page, estimateUrl, "add-milestone");
  await page.getByRole("button", { name: "Добавить этап оплаты" }).click();
  await milestoneAdded;

  return estimateUrl;
}

test("a customer returns to one portal, writes, hears back and loses access on revoke", async ({
  page,
  browser,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  await createPortalEstimate(page);

  await openTab(page, "Смета");
  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });

  await expect(shareInput).toBeVisible();

  const shareUrl = await shareInput.inputValue();
  const sharePath = new URL(shareUrl).pathname;

  const guest = await browser.newContext();
  await guest.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.90" });

  const guestPage = await guest.newPage();

  await guestPage.setViewportSize({ width: 390, height: 844 });

  const open = await guestPage.goto(sharePath);

  expect(open?.status()).toBe(200);
  expect(open?.headers()["x-robots-tag"]).toBe("noindex, nofollow");

  await expect(
    guestPage.getByRole("heading", { name: "Ремонт кухни" }),
  ).toBeVisible();
  await expect(guestPage.getByText("Поклейка обоев")).toBeVisible();
  await expect(guestPage.getByTestId("public-photo")).toHaveCount(1);
  await expect(guestPage.getByText("Выполнено по актам")).toHaveCount(0);
  await expect(guestPage.getByText("5 000 ₽").first()).toBeVisible();
  await expect(
    guestPage.getByRole("heading", { name: "Сообщения" }),
  ).toBeVisible();

  const guestThread = guestPage.locator("#messages");

  await guestThread.getByLabel("Имя", { exact: true }).fill("Мария Иванова");
  await guestThread
    .locator('textarea[name="body"]')
    .fill("Можно начать в понедельник?");
  await guestThread.locator('input[name="consent"]').check();
  await guestThread
    .getByRole("button", { name: "Отправить сообщение" })
    .click();

  await expect(guestThread.getByTestId("portal-message")).toHaveCount(1);
  await expect(
    guestThread.getByText("Можно начать в понедельник?"),
  ).toBeVisible();
  await expect(guestThread.getByText("Мария Иванова")).toBeVisible();
  await expect(
    guestThread.getByText("Сообщение отправлено исполнителю."),
  ).toBeVisible();

  // The owner sees the customer's words in the editor and answers there.
  await page.reload();
  await openTab(page, "Доступ");
  const ownerThread = page.locator("#portal-messages");

  await expect(
    ownerThread.getByRole("heading", { name: "Сообщения заказчика" }),
  ).toBeVisible();
  await expect(ownerThread.getByTestId("portal-owner-message")).toHaveCount(1);
  await expect(
    ownerThread.getByText("Можно начать в понедельник?"),
  ).toBeVisible();

  await ownerThread
    .locator('textarea[name="body"]')
    .fill("Да, начнём в понедельник в 9:00.");
  await ownerThread.getByRole("button", { name: "Отправить ответ" }).click();

  await expect(ownerThread.getByTestId("portal-owner-message")).toHaveCount(2);
  await expect(
    ownerThread.getByText("Да, начнём в понедельник в 9:00."),
  ).toBeVisible();

  // The same link now shows the answer, so the customer does not search a
  // messenger for it.
  await guestPage.reload();
  await expect(guestPage.getByTestId("portal-message")).toHaveCount(2);
  await expect(
    guestPage.getByText("Да, начнём в понедельник в 9:00."),
  ).toBeVisible();

  const overflow = await guestPage.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);

  // Revoking the link asks first, then closes the page, messages included.
  await openTab(page, "Смета");
  await page.getByRole("button", { name: "Отозвать", exact: true }).click();

  const revokeDialog = page.getByRole("dialog");

  await expect(revokeDialog).toBeVisible();
  await revokeDialog.getByRole("button", { name: "Отозвать ссылку" }).click();
  await expect(page.getByText("Ссылка не создана")).toBeVisible();

  const revoked = await guestPage.goto(sharePath);

  expect(revoked?.status()).toBe(404);

  await guest.close();
});
