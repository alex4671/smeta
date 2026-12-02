import { expect, test, type Page } from "@playwright/test";

import { signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function createPriceItem(
  page: Page,
  {
    kind,
    name,
    unit,
    price,
    cost,
  }: {
    kind?: "work" | "material";
    name: string;
    unit: string;
    price: string;
    cost: string;
  },
) {
  await page.goto("/price-list/new");

  if (kind) await page.locator('select[name="kind"]').selectOption(kind);

  await page.getByLabel("Название", { exact: true }).fill(name);
  await page.getByLabel("Единица", { exact: true }).fill(unit);
  await page.getByLabel("Цена, ₽", { exact: true }).fill(price);
  await page.getByLabel("Себестоимость, ₽", { exact: true }).fill(cost);
  await page.getByRole("button", { name: "Сохранить позицию" }).click();
  await expect(page).toHaveURL(/\/price-list$/);
}

async function createBathroomEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page
    .getByLabel("Название сметы", { exact: true })
    .fill("Санузел под ключ");
  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Санузел");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }),
  ).toHaveValue("Санузел");

  return estimateUrl;
}

test("a bathroom estimate carries materials, cost and margin, and hides one from the client", async ({
  page,
  browser,
}) => {
  await signUp(page);

  // The catalogue: a material and a work that consumes 1.05 m² of it per m²
  // with 10% waste.
  await createPriceItem(page, {
    kind: "material",
    name: "Керамогранит",
    unit: "м²",
    price: "900",
    cost: "500",
  });
  await createPriceItem(page, {
    name: "Укладка плитки",
    unit: "м²",
    price: "1500",
    cost: "800",
  });

  await page.getByRole("link", { name: "Укладка плитки", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Материалы работы" }),
  ).toBeVisible();
  await page
    .locator('select[name="materialPriceItemId"]')
    .selectOption({ index: 0 });
  await page.getByLabel("Норма на единицу", { exact: true }).fill("1,05");
  await page.getByLabel("Отходы, %", { exact: true }).fill("10");
  await page.getByRole("button", { name: "Добавить материал" }).click();
  await expect(page.getByText("Материал добавлен к работе.")).toBeVisible();
  await expect(page.getByText("Керамогранит", { exact: true })).toBeVisible();
  await expect(page.getByText(/Норма 1,05/)).toBeVisible();

  const estimateUrl = await createBathroomEstimate(page);

  // Inserting the work brings its material along as a child line.
  await page.locator("summary", { hasText: "Вставить из прайса" }).click();
  await page.getByLabel("Поиск по прайсу", { exact: true }).fill("плитк");
  await page.getByRole("button", { name: "Вставить Укладка плитки" }).click();

  await expect(
    page.getByRole("textbox", { name: "Название", exact: true }).first(),
  ).toHaveValue("Укладка плитки");
  await expect(
    page.getByRole("textbox", { name: "Название", exact: true }).nth(1),
  ).toHaveValue("Керамогранит");
  await expect(page.getByLabel("Количество материала")).toHaveValue("1,155");

  // 10 m² of work: the material becomes 10 x 1.05 x 1.10 = 11.55 m².
  await page.getByLabel("Количество", { exact: true }).fill("10");
  const quantitySaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Количество", { exact: true }).blur();
  await quantitySaved;

  await expect(page.getByLabel("Количество материала")).toHaveValue("11,55");

  // Client: 10 x 1 500 + 11.55 x 900 = 25 395. Cost: 10 x 800 + 11.55 x 500
  // = 13 775, so the margin is 11 620.
  await expect(
    page.getByText("25 395 ₽", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("13 775 ₽", { exact: true })).toBeVisible();
  await expect(page.getByText("11 620 ₽", { exact: true })).toBeVisible();

  // Create the customer's link while both lines are visible.
  await page.getByRole("button", { name: "Создать ссылку" }).click();
  const shareInput = page.getByLabel("Ссылка для заказчика", {
    exact: true,
  });
  const sharePath = new URL(await shareInput.inputValue()).pathname;

  const visibleGuest = await browser.newContext();
  const visiblePage = await visibleGuest.newPage();

  await visiblePage.setViewportSize({ width: 375, height: 812 });
  await visiblePage.goto(sharePath);
  await expect(visiblePage.getByText("Керамогранит")).toBeVisible();
  await expect(
    visiblePage.getByText("25 395 ₽", { exact: true }).first(),
  ).toBeVisible();
  await expect(visiblePage.getByText("Себестоимость")).toHaveCount(0);
  await expect(visiblePage.getByText("Маржа")).toHaveCount(0);
  expect(
    await visiblePage.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await visibleGuest.close();

  // Hiding the material removes it from the client total but not from cost.
  const hide = page.getByRole("checkbox", { name: "Видно клиенту" });
  await hide.uncheck();
  const hideSaved = waitForSave(page, estimateUrl);
  await hide.blur();
  await hideSaved;

  await expect(page.getByText("Скрыто от клиента")).toBeVisible();
  await expect(
    page.getByText("15 000 ₽", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("13 775 ₽", { exact: true })).toBeVisible();
  await expect(page.getByText("1 225 ₽", { exact: true })).toBeVisible();

  const hiddenGuest = await browser.newContext();
  const hiddenPage = await hiddenGuest.newPage();

  await hiddenPage.goto(sharePath);
  await expect(hiddenPage.getByText("Укладка плитки")).toBeVisible();
  await expect(hiddenPage.getByText("Керамогранит")).toHaveCount(0);
  await expect(
    hiddenPage.getByText("15 000 ₽", { exact: true }).first(),
  ).toBeVisible();
  await expect(hiddenPage.getByText("13 775 ₽")).toHaveCount(0);
  await expect(hiddenPage.getByText("1 225 ₽")).toHaveCount(0);
  await hiddenGuest.close();

  // Reload keeps the derived quantity and the hidden flag.
  await page.reload();
  await expect(page.getByLabel("Количество материала")).toHaveValue("11,55");
  await expect(page.getByText("Скрыто от клиента")).toBeVisible();
  await expect(page.getByText("1 225 ₽", { exact: true })).toBeVisible();
});
