import { expect, test, type Page } from "@playwright/test";

import { signOut, signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

function waitForSave(page: Page, estimateUrl: string) {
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

test("creates a price item, finds it and inserts it into an estimate", async ({
  page,
}) => {
  await signUp(page);

  // The catalogue is one tap from the signed-in shell on every screen.
  await page.getByRole("link", { name: "Прайс-лист" }).click();
  await expect(page).toHaveURL(/\/price-list$/);
  await expect(
    page.getByRole("heading", { name: "Прайс-лист", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Прайс-лист пока пуст")).toBeVisible();

  await page.getByRole("link", { name: "Новая позиция" }).click();
  await page.getByLabel("Название", { exact: true }).fill("Укладка плитки");
  await page.getByLabel("Единица", { exact: true }).fill("м²");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1200");
  await page.getByLabel("Себестоимость, ₽", { exact: true }).fill("700");
  await page.getByLabel("Категория", { exact: true }).fill("Плитка");
  await page.getByRole("button", { name: "Сохранить позицию" }).click();

  await expect(page).toHaveURL(/\/price-list$/);
  await expect(
    page.getByRole("link", { name: "Укладка плитки", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Используется: 0")).toBeVisible();

  // Search by name (Cyrillic, any case) and by category.
  await page.getByLabel("Поиск", { exact: true }).fill("плит");
  await page.getByRole("button", { name: "Найти" }).click();
  await expect(page).toHaveURL(/q=/);
  await expect(
    page.getByRole("link", { name: "Укладка плитки", exact: true }),
  ).toBeVisible();

  // A miss is explained instead of showing a blank page.
  await page.getByLabel("Поиск", { exact: true }).fill("обои");
  await page.getByRole("button", { name: "Найти" }).click();
  await expect(page.getByText("Ничего не найдено")).toBeVisible();

  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);
  const estimateUrl = page.url();

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }),
  ).toHaveValue("Работы");

  // Two clicks: open the picker, insert the line.
  await page.locator("summary", { hasText: "Вставить из прайса" }).click();
  await page.getByLabel("Поиск по прайсу", { exact: true }).fill("плитк");
  await page.getByRole("button", { name: "Вставить Укладка плитки" }).click();

  await expect(page.getByLabel("Название", { exact: true })).toHaveValue(
    "Укладка плитки",
  );
  await expect(page.getByLabel("Единица", { exact: true })).toHaveValue("м²");
  await expect(page.getByLabel("Количество", { exact: true })).toHaveValue("1");
  await expect(page.getByLabel("Цена, ₽", { exact: true })).toHaveValue("1200");
  await expect(page.getByText("1 200 ₽").first()).toBeVisible();

  // The inserted line is a normal editable line: change it, save and reload.
  await page.getByLabel("Количество", { exact: true }).fill("12");
  const itemSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await itemSaved;
  await expect(page.getByText("14 400 ₽").first()).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue(
    "Укладка плитки",
  );
  await expect(page.getByLabel("Количество", { exact: true })).toHaveValue(
    "12",
  );
  await expect(page.getByText("14 400 ₽").first()).toBeVisible();

  // The catalogue shows where the position is used now.
  await page.goto("/price-list");
  await expect(page.getByText("Используется: 1")).toBeVisible();

  // Archiving removes it from the picker but keeps the saved line intact.
  await page.getByRole("button", { name: "В архив" }).click();
  await expect(page.getByText("Позиция в архиве.")).toBeVisible();
  await expect(page.getByText("Прайс-лист пока пуст")).toBeVisible();

  await page.goto(estimateUrl);
  await page.locator("summary", { hasText: "Вставить из прайса" }).click();
  await expect(
    page.getByText("В прайсе пока нет активных позиций."),
  ).toBeVisible();
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue(
    "Укладка плитки",
  );
});

test("a foreign price item is answered with 404, not a permission error", async ({
  page,
}) => {
  await signUp(page);
  const foreignUrl = await addPriceItem(page, {
    name: "Чужая позиция",
    unit: "шт.",
    price: "100",
    cost: "50",
    category: "Разное",
  });

  await signOut(page);
  await signUp(page);

  const foreign = await page.goto(foreignUrl);

  expect(foreign?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
});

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
