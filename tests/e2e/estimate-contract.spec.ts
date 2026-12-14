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
    .getByLabel("Телефон заказчика", { exact: true })
    .fill("+7 900 111-22-33");

  const metaSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Телефон заказчика", { exact: true }).blur();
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

test("the customer signs the contract by click and the owner sees immutable evidence", async ({
  page,
  browser,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  await createEstimateWithContent(page);

  // Forming a contract also issues the stable public link it is signed from.
  // The button waits for every editor save; click only once it is enabled, so
  // an in-flight autosave cannot swallow the submit.
  await openTab(page, "Согласование");
  const createContract = page.getByRole("button", {
    name: "Сформировать договор",
  });

  await expect(createContract).toBeEnabled();
  await createContract.click();
  await expect(page.getByTestId("contract-status")).toHaveText(
    "Ожидает подписи",
  );

  await openTab(page, "Смета");
  const shareInput = page.getByLabel("Ссылка для заказчика", {
    exact: true,
  });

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
  await expect(guestPage.getByTestId("public-contract-status")).toHaveText(
    "Ожидает подписи",
  );
  await expect(
    guestPage.getByRole("link", { name: "Скачать договор" }),
  ).toBeVisible();

  await guestPage.getByRole("button", { name: "Подписать договор" }).click();

  const dialog = guestPage.getByRole("dialog");

  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Подписание договора")).toBeVisible();

  await dialog.getByLabel("Имя", { exact: true }).fill("Мария Иванова");
  await dialog.getByLabel("Телефон", { exact: true }).fill("+7 900 222-33-44");
  await dialog
    .getByLabel("Электронная почта", { exact: true })
    .fill("maria@example.com");
  await dialog.locator('input[name="consent"]').check();
  await dialog.getByRole("button", { name: "Подписать кликом" }).click();

  await expect(guestPage.getByTestId("public-contract-status")).toHaveText(
    "Подписан",
  );
  await expect(
    guestPage.getByTestId("public-contract-signature"),
  ).toContainText("Мария Иванова");
  await expect(
    guestPage.getByRole("button", { name: "Подписать договор" }),
  ).toHaveCount(0);

  // The signed PDF carries the mark, the evidence and the document hash.
  const pdfHref = await guestPage
    .getByRole("link", { name: "Скачать договор" })
    .getAttribute("href");

  if (!pdfHref) throw new Error("contract PDF link missing");

  const pdf = await guestPage.request.get(pdfHref);

  expect(pdf.status()).toBe(200);

  const text = await pdfText(await pdf.body());

  expect(text).toContain("Договор подряда");
  expect(text).toContain("Подписан простой электронной подписью");
  expect(text).toContain("SHA-256 документа");
  expect(text).toContain("203.0.113.80");

  // The owner sees the new status and the evidence after a reload.
  await page.reload();
  await openTab(page, "Согласование");
  await expect(page.getByTestId("contract-status")).toHaveText("Подписан");

  const proof = page.getByTestId("contract-proof");

  await expect(proof).toBeVisible();
  await expect(
    proof.getByText("Мария Иванова · +7 900 222-33-44"),
  ).toBeVisible();
  await expect(proof.getByText("IP: 203.0.113.80")).toBeVisible();
  await expect(proof.getByText(/User-Agent:/)).toBeVisible();
  await expect(page.getByTestId("contract-hash")).toContainText("SHA-256:");

  // A repeat from the customer does not create a second signature.
  await guestPage.goto(sharePath);
  await expect(
    guestPage.getByRole("button", { name: "Подписать договор" }),
  ).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("estimate-contract-row")).toHaveCount(1);

  // Termination is a separate status and keeps the signature.
  await page.getByRole("button", { name: "Расторгнуть" }).click();

  const terminateDialog = page.getByRole("dialog");

  await terminateDialog
    .getByRole("textbox", { name: /Причина/ })
    .fill("Заказчик передумал");
  await terminateDialog
    .getByRole("button", { name: "Расторгнуть", exact: true })
    .click();

  await expect(page.getByTestId("contract-status")).toHaveText("Расторгнут");
  await expect(page.getByTestId("contract-proof")).toBeVisible();

  await guestPage.reload();
  await expect(guestPage.getByTestId("public-contract-status")).toHaveText(
    "Расторгнут",
  );
  await expect(guestPage.getByText(/Заказчик передумал/)).toBeVisible();

  const scrollWidth = await guestPage.evaluate(
    () => document.documentElement.scrollWidth,
  );

  expect(scrollWidth).toBeLessThanOrEqual(390);

  await guest.close();
});
