import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

import { signUp } from "./helpers";

const FIXTURE = path.resolve("tests/e2e/fixtures/price-import.csv");
const JOB_URL = /\/price-list\/import\/[0-9a-f-]{36}$/;

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

async function uploadFixture(page: Page): Promise<void> {
  await page.goto("/price-list/import");
  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await page
    .getByRole("button", { name: "Загрузить и показать предпросмотр" })
    .click();
  await expect(page).toHaveURL(JOB_URL);
}

test("imports a csv with a preview, a row report and the catalogue rows", async ({
  page,
}) => {
  await signUp(page);

  await page.goto("/price-list");
  await page.getByRole("link", { name: "Импорт из файла" }).click();
  await expect(page).toHaveURL(/\/price-list\/import$/);

  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await page
    .getByRole("button", { name: "Загрузить и показать предпросмотр" })
    .click();

  await expect(page).toHaveURL(JOB_URL);
  await expect(
    page.getByRole("heading", { name: "Предпросмотр" }),
  ).toBeVisible();
  await expect(page.getByText("Укладка плитки").first()).toBeVisible();
  await expect(page.getByText("Керамогранит").first()).toBeVisible();

  // The invalid row is listed with its number and reason, and does not block
  // the rest of the file.
  await expect(
    page.getByRole("heading", { name: "Строки с ошибками" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Строка 5: Цена — число в рублях до двух знаков после запятой.",
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(page).toHaveURL(/confirmed=1$/);
  await expect(
    page.getByText("Импорт завершён: записано 3, обновлено 0, пропущено 0."),
  ).toBeVisible();

  await page.getByRole("link", { name: "Открыть прайс-лист" }).click();
  await expect(page).toHaveURL(/\/price-list$/);
  await expect(
    page.getByRole("link", { name: "Укладка плитки", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Керамогранит", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Поклейка обоев", exact: true }),
  ).toBeVisible();
});

test("requires a duplicate decision and cancelling writes nothing", async ({
  page,
}) => {
  await signUp(page);

  // Seed the catalogue through a first import.
  await uploadFixture(page);
  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(page).toHaveURL(/confirmed=1$/);

  // The same file again: every valid row is now a duplicate, and the import
  // cannot proceed without the user's explicit choice.
  await uploadFixture(page);
  await expect(page.getByRole("heading", { name: "Дубликаты" })).toBeVisible();
  await expect(
    page.getByText("Строка 2: Укладка плитки · м² — уже есть в прайсе"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(page).toHaveURL(JOB_URL);
  await expect(
    page.getByRole("heading", { name: "Предпросмотр" }),
  ).toBeVisible();

  await page.getByRole("radio", { name: "Пропустить дубликаты" }).check();
  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(page).toHaveURL(/confirmed=1$/);
  await expect(
    page.getByText("Импорт завершён: записано 0, обновлено 0, пропущено 3."),
  ).toBeVisible();

  // Cancel leaves the catalogue exactly as it was.
  await uploadFixture(page);
  await page.getByRole("button", { name: "Отменить импорт" }).click();
  await expect(page).toHaveURL(/\/price-list\/import\?canceled=1$/);
  await expect(page.getByText("Импорт отменён")).toBeVisible();

  await page.goto("/price-list");
  await expect(
    page.getByRole("link", { name: "Укладка плитки", exact: true }),
  ).toBeVisible();
});

test("the preview fits a 360 px phone without horizontal scrolling", async ({
  page,
}) => {
  await signUp(page);
  await uploadFixture(page);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();

  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
  await expect(page.getByText("Укладка плитки").first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Импортировать" }),
  ).toBeVisible();
});
