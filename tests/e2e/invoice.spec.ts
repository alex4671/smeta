import { expect, test, type Page } from "@playwright/test";

import { signUpOnPlan } from "./plan-helpers";
import { pdfText } from "./pdf-text";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function createEstimateWithLine(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page.getByLabel("Название сметы", { exact: true }).fill("Ремонт кухни");
  await page.getByLabel("Заказчик", { exact: true }).fill("Иван Петров");
  const metaSaved = waitForAction(page, estimateUrl, "save-meta");
  await page.getByLabel("Заказчик", { exact: true }).blur();
  await metaSaved;

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  const sectionAdded = waitForAction(page, estimateUrl, "add-section");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await sectionAdded;

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  await page.getByLabel("Название", { exact: true }).fill("Поклейка обоев");
  await page.getByRole("combobox", { name: /Единица/ }).fill("м²");
  await page.getByLabel("Количество", { exact: true }).fill("12,5");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");
  const itemSaved = waitForAction(page, estimateUrl, "save-item");
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await itemSaved;
  await expect(page.getByTestId("estimate-client-total")).toHaveText(
    "12 500 ₽",
  );

  return estimateUrl;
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

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

test("issue, download and cancel invoices with unique numbers", async ({
  page,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  const estimateUrl = await createEstimateWithLine(page);

  await page.getByTestId("invoices-panel").scrollIntoViewIfNeeded();
  await page
    .getByLabel("Назначение платежа", { exact: true })
    .fill("Оплата ремонта кухни");

  const firstIssued = waitForAction(page, estimateUrl, "issue-invoice");
  await page.getByRole("button", { name: "Выставить счёт" }).click();
  await firstIssued;

  await expect(page.getByTestId("invoice-row")).toHaveCount(1);
  await expect(page.getByTestId("invoice-number")).toHaveText(/СЧ-\d{4}-0001/);
  await expect(page.getByTestId("invoice-row")).toContainText("12 500 ₽");
  await expect(page.getByTestId("invoice-row")).toContainText(
    "Оплата ремонта кухни",
  );

  const downloadHref = await page
    .getByRole("link", { name: "Скачать счёт" })
    .first()
    .getAttribute("href");
  const download = page.waitForEvent("download");

  await page.getByRole("link", { name: "Скачать счёт" }).first().click();

  expect((await download).suggestedFilename()).toContain("Счёт-СЧ-");

  const response = await page.request.get(downloadHref!);
  const body = await response.body();
  const text = await pdfText(body);

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  expect(text).toContain("Счёт на оплату");
  expect(text).toContain("СЧ-");
  expect(text).toContain("Оплата ремонта кухни");
  expect(text).toContain("12 500");
  expect(text).toContain("Оплата переводом");
  expect(text).toMatch(/\/s\/v2\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{23}/);

  // The second invoice takes the next number, even on the same day.
  const secondIssued = waitForAction(page, estimateUrl, "issue-invoice");
  await page.getByRole("button", { name: "Выставить счёт" }).click();
  await secondIssued;

  await expect(page.getByTestId("invoice-row")).toHaveCount(2);

  const numbers = await page.getByTestId("invoice-number").allTextContents();

  expect(numbers.some((number) => number.endsWith("-0001"))).toBe(true);
  expect(numbers.some((number) => number.endsWith("-0002"))).toBe(true);

  // Canceling withdraws the document but keeps it in the history.
  const canceled = waitForAction(page, estimateUrl, "cancel-invoice");
  await page.getByRole("button", { name: "Отменить счёт" }).first().click();
  await canceled;

  await expect(
    page.getByTestId("invoice-status").filter({ hasText: "Отменён" }),
  ).toHaveCount(1);
  await expect(page.getByTestId("invoice-row")).toHaveCount(2);

  // Print-ready and readable from a 360 px phone.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(estimateUrl);
  await expect(page.getByTestId("invoices-panel")).toBeVisible();
  await expect(page.getByTestId("invoice-row")).toHaveCount(2);
  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
});
