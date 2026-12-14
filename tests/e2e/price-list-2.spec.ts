import { expect, test, type Page } from "@playwright/test";

import { signUp } from "./helpers";

export const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

export function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function addPriceItem(
  page: Page,
  {
    name = "Укладка плитки",
    unit = "м²",
    price = "1200",
    cost = "700",
    category = "Плитка",
  } = {},
): Promise<string> {
  await page.goto("/price-list/new");
  await page.getByLabel("Название", { exact: true }).fill(name);
  await page.getByLabel("Единица", { exact: true }).fill(unit);
  await page.getByLabel("Цена, ₽", { exact: true }).fill(price);
  await page.getByLabel("Себестоимость, ₽", { exact: true }).fill(cost);
  await page.getByLabel("Категория", { exact: true }).fill(category);
  await page.getByRole("button", { name: "Сохранить позицию" }).click();

  await expect(page).toHaveURL(/\/price-list$/);

  await page.getByRole("link", { name, exact: true }).click();
  await expect(page).toHaveURL(/\/price-list\/[0-9a-f-]{36}$/);

  return page.url();
}

test("the price list and the picker fit a 360 px phone", async ({ page }) => {
  await signUp(page);
  await addPriceItem(page);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/price-list");

  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
  await expect(
    page.getByRole("link", { name: "Укладка плитки", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "В архив" })).toBeVisible();
});
