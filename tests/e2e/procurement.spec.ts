import { expect, test, type Page } from "@playwright/test";

import { fillInlineField, inlineField } from "./helpers";
import { signUpOnPlan } from "./plan-helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

test.setTimeout(120_000);

function waitForSave(page: Page, url: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(url) &&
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
    category,
    supplier,
  }: {
    kind?: "work" | "material";
    name: string;
    unit: string;
    price: string;
    cost: string;
    category?: string;
    supplier?: string;
  },
) {
  await page.goto("/price-list/new");

  if (kind) await page.locator('select[name="kind"]').selectOption(kind);

  await page.getByLabel("Название", { exact: true }).fill(name);
  await page.getByLabel("Единица", { exact: true }).fill(unit);
  await page.getByLabel("Цена, ₽", { exact: true }).fill(price);
  await page.getByLabel("Себестоимость, ₽", { exact: true }).fill(cost);

  if (category)
    await page.getByLabel("Категория", { exact: true }).fill(category);
  if (supplier)
    await page.getByLabel("Поставщик", { exact: true }).fill(supplier);

  await page.getByRole("button", { name: "Сохранить позицию" }).click();
  await expect(page).toHaveURL(/\/price-list$/);
}

async function attachMaterial(page: Page) {
  await page
    .getByRole("link", { name: "Укладка плитки 33", exact: true })
    .click();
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
  await expect(
    page.getByText("Керамогранит 33", { exact: true }),
  ).toBeVisible();
}

async function createEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page
    .getByLabel("Название сметы", { exact: true })
    .fill("Санузел: закупки");
  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Санузел");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(inlineField(page, "Раздел")).toHaveText("Санузел");

  return estimateUrl;
}

test("the foreman collects a purchase list, compares manual prices and keeps marks after the estimate changes", async ({
  page,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  await createPriceItem(page, {
    kind: "material",
    name: "Керамогранит 33",
    unit: "м²",
    price: "900",
    cost: "500",
    category: "Плитка",
    supplier: "Стройбаза 33",
  });
  await createPriceItem(page, {
    name: "Укладка плитки 33",
    unit: "м²",
    price: "1500",
    cost: "800",
  });
  await attachMaterial(page);

  const estimateUrl = await createEstimate(page);

  // 10 m² of work with norm 1.05 and 10% waste means 11.55 m² of tile.
  await page.locator("summary", { hasText: "Вставить из прайса" }).click();
  await page
    .getByLabel("Поиск по прайсу", { exact: true })
    .fill("Укладка плитки 33");
  await page
    .getByRole("button", { name: "Вставить Укладка плитки 33" })
    .click();
  const savedQuantity = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Количество", "10");
  await savedQuantity;
  await expect(page.getByLabel("Количество материала")).toHaveValue("11,55");

  await page.getByRole("button", { name: "Действия со сметой" }).click();
  await page.getByRole("menuitem", { name: "Закупки", exact: true }).click();
  await expect(page).toHaveURL(estimateUrl + "/procurement");

  const procurement = page.getByTestId("procurement-page");

  await expect(page.getByTestId("procurement-manual-note")).toContainText(
    "Сервис не подключается к магазинам",
  );
  await expect(page.getByTestId("procurement-plan-total")).toHaveText(
    "5 775 ₽",
  );
  await expect(page.getByTestId("procurement-list-total")).toHaveText(
    "5 775 ₽",
  );
  await expect(procurement.getByTestId("procurement-group")).toContainText(
    "Стройбаза 33",
  );

  const item = page.getByTestId("procurement-item");
  await expect(item.getByLabel("Количество", { exact: true })).toHaveValue(
    "11,55",
  );

  // Order 12 m² and keep the supplier from the catalogue.
  await item.getByLabel("Статус").selectOption("ordered");
  await item.getByLabel("Количество", { exact: true }).fill("12");
  await item.getByLabel("Заметка").fill("Плитка под заказ");
  const savedMark = page.waitForResponse(
    (response) =>
      response.url().includes("/procurement") &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
  await item.getByRole("button", { name: "Сохранить отметку" }).click();
  await savedMark;
  await expect(page.getByText("Отметка сохранена.")).toBeVisible();

  await page.reload();
  const reloaded = page.getByTestId("procurement-item");
  await expect(reloaded.getByLabel("Статус")).toHaveValue("ordered");
  await expect(reloaded.getByLabel("Количество", { exact: true })).toHaveValue(
    "12",
  );
  await expect(reloaded.getByLabel("Заметка")).toHaveValue("Плитка под заказ");
  await expect(page.getByTestId("procurement-list-total")).toHaveText(
    "6 000 ₽",
  );
  await expect(page.getByTestId("procurement-difference")).toHaveText("+225 ₽");

  // Manual supplier prices: the page says it does not parse shops.
  const offerForm = reloaded.getByTestId("procurement-offer-form");
  const savedOffer = page.waitForResponse(
    (response) =>
      response.url().includes("/procurement") &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
  await offerForm.getByLabel("Поставщик", { exact: true }).fill("Плитка-Плюс");
  await offerForm.getByLabel("Цена за единицу, ₽", { exact: true }).fill("480");
  await offerForm.getByRole("button", { name: "Добавить цену" }).click();
  await savedOffer;
  await expect(page.getByText("Цена поставщика добавлена.")).toBeVisible();

  const offers = page
    .getByTestId("procurement-item")
    .getByTestId("procurement-offers");
  await expect(offers).toContainText("Плитка-Плюс");
  await expect(offers).toContainText("480 ₽");

  // Reload keeps the mark, the manual quantity, the note and the offer.
  await page.reload();
  const persisted = page.getByTestId("procurement-item");
  await expect(persisted.getByLabel("Статус")).toHaveValue("ordered");
  await expect(persisted.getByLabel("Количество", { exact: true })).toHaveValue(
    "12",
  );
  await expect(persisted.getByLabel("Заметка")).toHaveValue("Плитка под заказ");
  await expect(persisted.getByTestId("procurement-offers")).toContainText(
    "Плитка-Плюс",
  );

  // The print and copy controls exist for a purchase run.
  await expect(page.getByRole("button", { name: "Печать" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Копировать список" }),
  ).toBeVisible();
});
