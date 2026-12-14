import { expect, test, type Page } from "@playwright/test";

import { fillInlineField, inlineField, openTab } from "./helpers";
import { signUpOnPlan } from "./plan-helpers";
import { pdfText } from "./pdf-text";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;
const LOGO =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function fillProfile(page: Page) {
  await page.goto("/profile");
  await page.getByLabel("Название исполнителя").fill("Бригада Ивана");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 900 111-22-33");
  await page.getByLabel("Электронная почта").fill("brigada@example.com");
  await page.getByLabel("Адрес").fill("г. Москва, ул. Строителей, 7");

  await page
    .getByLabel("Исполнитель", { exact: true })
    .fill("ИП Иванов Иван Иванович");
  await page.getByLabel("ИНН", { exact: true }).fill("7701234567");
  await page.getByLabel("ОГРН / ОГРНИП").fill("321770000000001");
  await page.getByLabel("Банк", { exact: true }).fill("Т-Банк");
  await page.getByLabel("Расчётный счёт").fill("40802810000000000001");
  await page.getByLabel("БИК", { exact: true }).fill("044525974");
  await page.getByLabel("Корреспондентский счёт").fill("30101810145250000974");

  await page
    .getByLabel("Что входит в стоимость")
    .fill("Работы и материалы по смете, вывоз мусора.");
  await page
    .getByLabel("Что не входит в стоимость")
    .fill("Демонтаж сверх сметы и доставка за город.");
  await page.getByLabel("Сроки выполнения").fill("30 рабочих дней.");
  await page.getByLabel("Порядок оплаты").fill("Аванс 50% при подписании.");
  await page.getByLabel("Гарантия").fill("12 месяцев на работы.");
  await page
    .getByLabel("Форс-мажор")
    .fill("Сроки сдвигаются при обстоятельствах вне контроля сторон.");

  await page.getByRole("button", { name: "Сохранить профиль" }).click();
  await expect(page.getByText("Профиль сохранён.")).toBeVisible();

  await page.locator("#signature-file").setInputFiles({
    name: "signature.png",
    mimeType: "image/png",
    buffer: Buffer.from(LOGO, "base64"),
  });
  await page.getByRole("button", { name: "Загрузить подпись" }).click();
  await expect(page.getByText("Подпись сохранена.")).toBeVisible();

  await page.locator("#stamp-file").setInputFiles({
    name: "stamp.png",
    mimeType: "image/png",
    buffer: Buffer.from(LOGO, "base64"),
  });
  await page.getByRole("button", { name: "Загрузить печать" }).click();
  await expect(page.getByText("Печать сохранена.")).toBeVisible();
}

async function createEstimate(page: Page): Promise<string> {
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

  // A per-estimate override wins over the profile wording.
  await openTab(page, "Документ");
  await page
    .getByLabel("Порядок оплаты")
    .fill("Оплата по этапам: 30%, 40%, 30%.");
  const termsSaved = waitForSave(page, estimateUrl);
  await page.getByRole("button", { name: "Сохранить условия" }).click();
  await termsSaved;
  await expect(page.getByText("Условия сохранены.")).toBeVisible();

  return estimateUrl;
}

test("owner downloads a 2-page PDF with terms, approval and a working QR", async ({
  page,
  browser,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  await fillProfile(page);
  const estimateUrl = await createEstimate(page);

  await openTab(page, "Смета");
  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });
  await expect(shareInput).toBeVisible();

  const shareUrl = await shareInput.inputValue();
  const sharePath = new URL(shareUrl).pathname;

  // The signed link is reproducible: it survives both a reload and a second
  // download, which is what makes the QR in the PDF stable.
  await page.reload();
  await expect(
    page.getByLabel("Ссылка для заказчика", { exact: true }),
  ).toHaveValue(shareUrl);

  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  await guestPage.goto(sharePath);
  await guestPage.getByRole("button", { name: "Согласовать смету" }).click();

  const dialog = guestPage.getByRole("dialog");

  await dialog.getByLabel("Имя", { exact: true }).fill("Мария Иванова");
  await dialog.getByLabel("Телефон", { exact: true }).fill("+7 900 222-33-44");
  await dialog.locator('input[name="consent"]').check();
  await dialog
    .getByRole("button", { name: "Согласовать", exact: true })
    .click();
  await expect(guestPage.getByTestId("public-approval-status")).toContainText(
    "Смета согласована",
  );

  const sharePdf = await guestPage.request.get(sharePath + "/pdf");
  const shareText = await pdfText(await sharePdf.body());

  expect(sharePdf.status()).toBe(200);
  expect(shareText).toContain("Условия и реквизиты");
  expect(shareText).toContain("Работы и материалы по смете, вывоз мусора.");
  expect(shareText).toContain("Демонтаж сверх сметы и доставка за город.");
  expect(shareText).toContain("Сроки сдвигаются при обстоятельствах");
  expect(shareText).toContain("Оплата по этапам: 30%, 40%, 30%.");
  expect(shareText).toContain("ИНН");
  expect(shareText).toContain("7701234567");
  expect(shareText).toContain("40802810000000000001");
  expect(shareText).toContain("Согласовано");
  expect(shareText).not.toContain("Сделано в Смете");
  expect(shareText).not.toContain("Аванс 50% при подписании.");

  const qrPath = shareText.match(
    /\/s\/v2\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{23}/,
  )?.[0];

  expect(qrPath).toBe(sharePath);

  // The address printed under the QR is a living public page.
  const qrResponse = await guestPage.request.get(qrPath!);

  expect(qrResponse.status()).toBe(200);
  await guest.close();

  // A re-downloaded owner PDF carries the same living link.
  const ownerPdf = await page.request.get(estimateUrl + "/pdf");
  const ownerText = await pdfText(await ownerPdf.body());

  expect(ownerText).toContain(qrPath!);
  expect(ownerText).toContain("Согласовано");

  // Revocation closes the page and removes the QR from the next document.
  await page.getByRole("button", { name: "Отозвать", exact: true }).click();

  const revokeDialog = page.getByRole("dialog");

  await expect(revokeDialog).toBeVisible();
  await revokeDialog.getByRole("button", { name: "Отозвать ссылку" }).click();
  await expect(page.getByText("Ссылка не создана")).toBeVisible();

  const revoked = await page.request.get(qrPath!);

  expect(revoked.status()).toBe(404);

  const afterRevoke = await page.request.get(estimateUrl + "/pdf");
  const afterRevokeText = await pdfText(await afterRevoke.body());

  expect(afterRevokeText).not.toContain(qrPath!);
  expect(afterRevokeText).toContain("Ссылка для согласования не создана");
});
