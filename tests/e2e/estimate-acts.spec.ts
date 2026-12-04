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

test("issue acts, warn about a duplicate period and show progress publicly", async ({
  page,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  const estimateUrl = await createEstimateWithLine(page);
  const factInput = page.getByLabel("Факт: Поклейка обоев");

  await page.getByTestId("acts-panel").scrollIntoViewIfNeeded();
  await page.getByLabel("Начало периода", { exact: true }).fill("2026-12-01");
  await page.getByLabel("Конец периода", { exact: true }).fill("2026-12-15");
  await factInput.fill("5");

  const firstIssued = waitForAction(page, estimateUrl, "issue-act");
  await page.getByRole("button", { name: "Сформировать акт" }).click();
  await firstIssued;

  await expect(page.getByTestId("act-row")).toHaveCount(1);
  await expect(page.getByTestId("act-number")).toHaveText(/АКТ-\d{4}-0001/);
  await expect(page.getByTestId("act-row")).toContainText("5 000 ₽");
  await expect(page.getByTestId("act-period")).toHaveText(
    "01.12.2026 — 15.12.2026",
  );
  await expect(page.getByTestId("act-progress")).toHaveText("40%");

  // The same period is a warning, not a silent second document.
  const duplicateChecked = waitForAction(page, estimateUrl, "issue-act");
  await page.getByRole("button", { name: "Сформировать акт" }).click();
  await duplicateChecked;

  await expect(page.getByText("Такой акт уже есть")).toBeVisible();
  await expect(page.getByTestId("act-row")).toHaveCount(1);

  await page.getByLabel("Всё равно сформировать акт за этот период").check();
  const confirmed = waitForAction(page, estimateUrl, "issue-act");
  await page.getByRole("button", { name: "Сформировать повторно" }).click();
  await confirmed;

  await expect(page.getByTestId("act-row")).toHaveCount(2);
  await expect(page.getByTestId("act-progress")).toHaveText("80%");

  // A different period closes the remaining volume and reaches 100%.
  await page.getByLabel("Конец периода", { exact: true }).fill("2026-12-31");
  await factInput.fill("2,5");
  const lastIssued = waitForAction(page, estimateUrl, "issue-act");
  await page.getByRole("button", { name: "Сформировать акт" }).click();
  await lastIssued;

  await expect(page.getByTestId("act-row")).toHaveCount(3);
  await expect(page.getByTestId("act-progress")).toHaveText("100%");
  await expect(page.getByText("смета закрыта полностью")).toBeVisible();

  const downloadHref = await page
    .getByRole("link", { name: "Скачать акт" })
    .first()
    .getAttribute("href");
  const response = await page.request.get(downloadHref!);
  const text = await pdfText(await response.body());

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  expect(text).toContain("Акт выполненных работ");
  expect(text).toContain("01.12.2026 — 31.12.2026");
  expect(text).toContain("Подпись исполнителя");
  expect(text).toContain("Подпись заказчика");

  // The customer opens the same living link and sees the billed progress.
  await page.getByTestId("acts-panel").scrollIntoViewIfNeeded();
  const shareUrl = await page
    .getByLabel("Ссылка для заказчика", { exact: true })
    .inputValue();

  expect(shareUrl).toMatch(/\/s\/v2\./);

  const sharePath = new URL(shareUrl);

  await page.goto(sharePath.pathname + sharePath.search);
  await expect(page.getByTestId("public-progress")).toBeVisible();
  await expect(page.getByTestId("public-progress-percent")).toHaveText("100%");
  await expect(page.getByRole("link", { name: "Скачать акт" })).toHaveCount(3);

  const publicHref = await page
    .getByRole("link", { name: "Скачать акт" })
    .first()
    .getAttribute("href");
  const publicPdf = await page.request.get(publicHref!);
  const publicText = await pdfText(await publicPdf.body());

  expect(publicPdf.status()).toBe(200);
  expect(publicText).toContain("Акт выполненных работ");

  // Readable from a 360 px phone without horizontal scrolling.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  await expect(page.getByTestId("public-progress")).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
});
