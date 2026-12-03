import { expect, test, type Page } from "@playwright/test";

import { signUp } from "./helpers";
import { pdfText } from "./pdf-text";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

function waitForPost(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function createSharedEstimate(page: Page): Promise<string> {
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
  const metaSaved = waitForPost(page, estimateUrl);
  await page.getByLabel("Заказчик", { exact: true }).blur();
  await metaSaved;

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  const sectionAdded = waitForPost(page, estimateUrl);
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await sectionAdded;

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  await page.getByRole("combobox", { name: /Единица/ }).fill("м²");
  await page.getByLabel("Количество", { exact: true }).fill("12,5");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");

  // Each field autosaves on blur and the revalidation replaces the item row,
  // so finish one save before typing into the next field.
  const priceSaved = waitForPost(page, estimateUrl);

  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await priceSaved;

  // Other panels (client, object) also have a "name" input; the item row is
  // the one whose form carries the item draft key.
  const itemName = page
    .locator('form[data-draft-key^="item:"] input[name="name"]')
    .first();

  await itemName.fill("Поклейка обоев");

  const nameSaved = waitForPost(page, estimateUrl);

  await itemName.blur();
  await nameSaved;

  await expect(
    page.locator('form[data-draft-key^="item:"] input[name="name"]').first(),
  ).toHaveValue("Поклейка обоев");

  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });

  await expect(shareInput).toBeVisible();

  return new URL(await shareInput.inputValue()).pathname;
}

test("the customer switches the portal and PDFs between four languages and the choice sticks", async ({
  page,
  browser,
}) => {
  await signUp(page);
  const sharePath = await createSharedEstimate(page);

  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  await guestPage.setViewportSize({ width: 390, height: 844 });

  const opened = await guestPage.goto(sharePath);

  expect(opened?.status()).toBe(200);

  // Russian is the default for a new visitor.
  await expect(
    guestPage.getByRole("heading", { name: "Ремонт кухни" }),
  ).toBeVisible();
  await expect(guestPage.getByText("Документ")).toBeVisible();
  await expect(
    guestPage.getByRole("link", { name: "Скачать PDF" }),
  ).toBeVisible();

  // English: only the shell changes, the entered item stays as typed.
  await guestPage.getByTestId("public-language-en").click();

  await expect(
    guestPage.getByRole("heading", { name: "Document" }),
  ).toBeVisible();
  await expect(guestPage.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(guestPage.getByText("Customer")).toBeVisible();
  await expect(guestPage.getByText("Total", { exact: true })).toBeVisible();
  await expect(guestPage.getByText("Поклейка обоев")).toBeVisible();
  await expect(
    guestPage.getByRole("link", { name: "Download PDF" }),
  ).toBeVisible();

  const cookies = await guest.cookies();
  const localeCookie = cookies.find((cookie) => cookie.name === "smeta_locale");

  expect(localeCookie?.value).toBe("en");

  const overflow = await guestPage.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);

  // The cookie remembers the choice on the next plain opening.
  await guestPage.goto(sharePath);
  await expect(
    guestPage.getByRole("heading", { name: "Document" }),
  ).toBeVisible();

  // English PDF: the layout and the text extraction both use the language.
  const englishPdf = await guestPage.request.get(sharePath + "/pdf?lang=en");

  expect(englishPdf.status()).toBe(200);

  const englishText = pdfText(await englishPdf.body());

  expect(englishText).toContain("Description");
  expect(englishText).toContain("Total");
  expect(englishText).toContain("Page 1 of 2");
  expect(englishText).toContain("Поклейка обоев");
  expect(englishText).not.toContain("Наименование");

  const download = guestPage.waitForEvent("download");

  await guestPage.getByRole("link", { name: "Download PDF" }).click();

  expect((await download).suggestedFilename()).toBe(
    "Estimate-" + new Date().toISOString().slice(0, 10) + ".pdf",
  );

  // Turkish exercises ş, ı, ğ and ç in both the page and the PDF.
  await guestPage.goto(sharePath + "?lang=tr");
  await expect(guestPage.locator("html")).toHaveAttribute("lang", "tr-TR");
  await expect(guestPage.getByText("Belge")).toBeVisible();
  await expect(guestPage.getByText("Müşteri")).toBeVisible();
  await expect(guestPage.getByText("Toplam", { exact: true })).toBeVisible();
  expect(
    await guestPage.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);

  const turkishPdf = await guestPage.request.get(sharePath + "/pdf?lang=tr");
  const turkishText = pdfText(await turkishPdf.body());

  expect(turkishText).toContain("Açıklama");
  expect(turkishText).toContain("Toplam");
  expect(turkishText).toContain("Sayfa 1 / 2");

  // Uzbek Latin uses the modifier letters oʻ and gʻ.
  await guestPage.goto(sharePath + "?lang=uz");
  await expect(guestPage.locator("html")).toHaveAttribute("lang", "uz-Latn-UZ");
  await expect(guestPage.getByText("Hujjat")).toBeVisible();
  await expect(guestPage.getByText("Buyurtmachi")).toBeVisible();
  await expect(guestPage.getByText("Jami", { exact: true })).toBeVisible();
  expect(
    await guestPage.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);

  const uzbekPdf = await guestPage.request.get(sharePath + "/pdf?lang=uz");
  const uzbekText = pdfText(await uzbekPdf.body());

  expect(uzbekText).toContain("Nomi");
  expect(uzbekText).toContain("Sahifa 1 / 2");
  expect(uzbekText).toContain("Boʻlim jami");

  await guest.close();
});
