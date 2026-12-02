import { expect, test, type Page } from "@playwright/test";

import { signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function createBlankEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();

  await expect(page).toHaveURL(ESTIMATE_URL);

  return page.url();
}

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

test("creates an estimate from a template and keeps the copy editable", async ({
  page,
}) => {
  await signUp(page);

  // The list offers the way to the creation page next to the blank button.
  await page.goto("/estimates");
  await page.getByRole("link", { name: "Создать из шаблона" }).click();
  await expect(page).toHaveURL(/\/estimates\/new$/);

  await expect(
    page.getByRole("heading", { name: "Новая смета" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Санузел" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Электромонтаж" }),
  ).toBeVisible();
  await expect(page.getByText("Пустая смета")).toBeVisible();

  // A blank estimate is still one click away from the same page.
  await page.getByRole("button", { name: "Создать пустую смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);
  await expect(
    page.getByText("В смете пока нет разделов и позиций"),
  ).toBeVisible();

  await page.goto("/estimates/new");
  await page
    .getByRole("button", { name: "Создать из шаблона «Ремонт квартиры»" })
    .click();

  await expect(page).toHaveURL(ESTIMATE_URL);
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();

  // The template's four sections and their lines arrived as real rows.
  const sections = page.getByRole("textbox", { name: "Раздел", exact: true });
  await expect(sections).toHaveCount(4);
  await expect(sections.first()).toHaveValue("Демонтаж");

  const names = page.getByRole("textbox", { name: "Название", exact: true });
  await expect(names).toHaveCount(14);
  await expect(names.first()).toHaveValue("Демонтаж старых обоев");
  await expect(page.getByText("225 000 ₽").first()).toBeVisible();

  // The copy is a normal estimate: edit a price, save and read it back.
  const firstPrice = page.getByLabel("Цена, ₽", { exact: true }).first();
  await firstPrice.fill("150");

  const saved = waitForSave(page, page.url());
  await firstPrice.blur();
  await saved;

  await expect(page.getByText("226 800 ₽").first()).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();
  await expect(page.getByLabel("Цена, ₽", { exact: true }).first()).toHaveValue(
    "150",
  );
  await expect(page.getByText("226 800 ₽").first()).toBeVisible();
});

test("offers a previous item in the datalist and fills the empty fields", async ({
  page,
}) => {
  await signUp(page);
  const firstUrl = await createBlankEstimate(page);

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();

  await page.getByLabel("Название", { exact: true }).fill("Поклейка обоев");
  await page.getByRole("combobox", { name: /Единица/ }).fill("м²");
  await page.getByLabel("Количество", { exact: true }).fill("10");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("450");

  const saved = waitForSave(page, firstUrl);
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await saved;
  await expect(page.getByText("4 500 ₽").first()).toBeVisible();

  // A second estimate of the same owner sees the line from the first one.
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  await expect(
    page.locator('#estimate-item-names option[value="Поклейка обоев"]'),
  ).toHaveCount(1);

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();

  // The new line starts with an empty unit and a zero price; the known name
  // supplies both, so the user only types the quantity.
  await page.getByLabel("Название", { exact: true }).fill("Поклейка обоев");
  await expect(page.getByRole("combobox", { name: /Единица/ })).toHaveValue(
    "м²",
  );
  await expect(page.getByLabel("Цена, ₽", { exact: true })).toHaveValue("450");
});

test("the fourth free estimate is blocked when created from a template", async ({
  page,
}) => {
  await signUp(page);

  for (let index = 0; index < 3; index += 1) {
    await createBlankEstimate(page);
  }

  await page.goto("/estimates/new");
  await expect(page.getByText("Достигнут лимит бесплатных смет")).toBeVisible();

  await page
    .getByRole("button", { name: "Создать из шаблона «Санузел»" })
    .click();

  await expect(page).toHaveURL(/\/estimates\/new$/);
  await expect(page.getByText("Достигнут лимит бесплатных смет")).toBeVisible();

  await page.goto("/estimates");
  await expect(page.getByRole("link", { name: "Новая смета" })).toHaveCount(3);
});
