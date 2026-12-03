import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

import { signUp } from "./helpers";

const FIXTURE = path.resolve("tests/e2e/fixtures/old-estimate.csv");
const JOB_URL = /\/estimates\/import\/[0-9a-f-]{36}$/;

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

async function uploadFixture(page: Page, file = FIXTURE): Promise<void> {
  await page.goto("/estimates/import");
  await page.locator('input[type="file"]').setInputFiles(file);
  await page
    .getByRole("button", { name: "Загрузить и показать предпросмотр" })
    .click();
  await expect(page).toHaveURL(JOB_URL);
}

test("imports an old csv into a checked estimate and the price list", async ({
  page,
}) => {
  await signUp(page);

  await page.goto("/estimates");
  await page.getByRole("link", { name: "Импорт старой сметы" }).first().click();
  await expect(page).toHaveURL(/\/estimates\/import$/);

  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await page
    .getByRole("button", { name: "Загрузить и показать предпросмотр" })
    .click();

  await expect(page).toHaveURL(JOB_URL);
  await expect(
    page.getByRole("heading", { name: "Предпросмотр импорта" }),
  ).toBeVisible();
  await expect(page.locator('input[name="row-1-name"]')).toHaveValue(
    "Укладка плитки",
  );
  await expect(page.locator('input[name="row-2-name"]')).toHaveValue(
    "Керамогранит",
  );

  // The contractor edits a quantity before anything is written.
  await page.getByLabel("Количество").first().fill("10");
  await page.getByLabel("В прайс-лист").check();
  await page
    .getByRole("button", { name: "Перенести отмеченные строки" })
    .click();

  await expect(page).toHaveURL(/\/estimates\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name: "old-estimate" }),
  ).toBeVisible();
  await expect(page.getByText("28 806 ₽").first()).toBeVisible();

  await page.goto("/price-list");
  await expect(
    page.getByRole("link", { name: "Укладка плитки", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Керамогранит", exact: true }),
  ).toBeVisible();
});

test("refuses a pdf honestly and does not spend the import limit", async ({
  page,
}) => {
  await signUp(page);
  await page.goto("/estimates/import");

  await page.locator('input[type="file"]').setInputFiles({
    name: "old-estimate.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\n1 0 obj\n"),
  });
  // The file input is controlled: wait until React has taken the file before
  // submitting, otherwise a loaded machine posts an empty form.
  await expect(page.getByText("old-estimate.pdf")).toBeVisible();
  await page
    .getByRole("button", { name: "Загрузить и показать предпросмотр" })
    .click();

  await expect(page).toHaveURL(/\/estimates\/import$/);
  await expect(page.getByText(/PDF пока не распознаётся/)).toBeVisible();
  await expect(page.getByTestId("estimate-import-quota")).toContainText(
    "0 из 3",
  );
});

test("the preview fits a 360 px phone without horizontal scrolling", async ({
  page,
}) => {
  await signUp(page);
  await uploadFixture(page);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();

  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
  await expect(
    page.getByRole("heading", { name: "Предпросмотр импорта" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Перенести отмеченные строки" }),
  ).toBeVisible();
});
