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

async function addPriceItem(page: Page) {
  await page.goto("/price-list/new");
  await page.getByLabel("Название", { exact: true }).fill("Укладка плитки");
  await page.getByLabel("Единица", { exact: true }).fill("м²");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1200");
  await page.getByLabel("Себестоимость, ₽", { exact: true }).fill("700");
  await page.getByLabel("Категория", { exact: true }).fill("Плитка");
  await page.getByRole("button", { name: "Сохранить позицию" }).click();
  await expect(page).toHaveURL(/\/price-list$/);
}

async function estimateWithTileLine(page: Page) {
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

  await page.locator("summary", { hasText: "Вставить из прайса" }).click();
  await page.getByLabel("Поиск по прайсу", { exact: true }).fill("плитк");
  await page.getByRole("button", { name: "Вставить Укладка плитки" }).click();
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue(
    "Укладка плитки",
  );

  return estimateUrl;
}

test("saves a section as a package, inserts it and edits the quantities", async ({
  page,
}) => {
  await signUp(page);
  await addPriceItem(page);
  const estimateUrl = await estimateWithTileLine(page);

  // The editor can save a whole section back into the catalogue.
  await page.locator("summary", { hasText: "Сохранить как пакет" }).click();
  const savePanel = page
    .locator("details", {
      has: page.locator("summary", { hasText: "Сохранить как пакет" }),
    })
    .last();
  const sectionSaveForm = savePanel.locator("form").filter({
    has: page.getByRole("button", { name: "Сохранить раздел как пакет" }),
  });
  await sectionSaveForm
    .getByLabel("Название пакета", { exact: true })
    .fill("Ванная под ключ");
  const packageSaved = waitForSave(page, estimateUrl);
  await savePanel
    .getByRole("button", { name: "Сохранить раздел как пакет" })
    .click();
  await packageSaved;

  // The package list shows the new package and the package page its snapshot.
  await page.goto("/price-list/packages");
  await page
    .getByRole("link", { name: "Ванная под ключ", exact: true })
    .click();
  await expect(page).toHaveURL(/\/price-list\/packages\/[0-9a-f-]{36}$/);
  const packageUrl = page.url();
  await expect(page.getByText("1 200 ₽ / м²").first()).toBeVisible();

  // Change the quantity in the package; it is the value insertion starts with.
  const packageLine = page.locator("form").filter({
    has: page.getByRole("button", { name: "Сохранить количество" }),
  });
  await packageLine.getByLabel("Количество", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Сохранить количество" }).click();
  await expect(page.getByText("Количество сохранено.")).toBeVisible();

  // Insert the package into a brand-new section of the same estimate.
  await page.goto(estimateUrl);
  await page.locator("summary", { hasText: "Вставить пакет" }).click();
  await page.getByLabel("Куда вставить", { exact: true }).selectOption("");
  await page
    .getByLabel("Название нового раздела для пакета", { exact: true })
    .fill("Из пакета");
  const packageInserted = waitForSave(page, estimateUrl);
  await page
    .getByRole("button", { name: "Вставить пакет Ванная под ключ" })
    .click();
  await packageInserted;

  const newSection = page
    .getByRole("textbox", { name: "Раздел", exact: true })
    .last();
  await expect(newSection).toHaveValue("Из пакета");
  await expect(page.getByLabel("Название", { exact: true }).last()).toHaveValue(
    "Укладка плитки",
  );
  await expect(
    page.getByLabel("Количество", { exact: true }).last(),
  ).toHaveValue("3");
  await expect(page.getByLabel("Цена, ₽", { exact: true }).last()).toHaveValue(
    "1200",
  );
  await expect(page.getByText("3 600 ₽").first()).toBeVisible();

  // The inserted row is a normal estimate line: edit it and reload.
  await page.getByLabel("Количество", { exact: true }).last().fill("4");
  const saved = waitForSave(page, estimateUrl);
  await page.getByLabel("Цена, ₽", { exact: true }).last().blur();
  await saved;
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }).last(),
  ).toHaveValue("Из пакета");
  await expect(
    page.getByLabel("Количество", { exact: true }).last(),
  ).toHaveValue("4");
  await expect(page.getByText("4 800 ₽").first()).toBeVisible();

  // Mobile stays usable: the package page and the picker do not overflow.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(packageUrl);
  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
  await page.goto(estimateUrl);
  await page.locator("summary", { hasText: "Вставить пакет" }).click();
  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
  await expect(
    page.getByRole("button", { name: "Вставить пакет Ванная под ключ" }),
  ).toBeVisible();
});

test("a foreign package is answered with 404", async ({ page }) => {
  await signUp(page);
  await addPriceItem(page);
  await page.goto("/price-list/packages/new");
  await page.getByLabel("Название", { exact: true }).fill("Чужой пакет");
  await page.getByRole("button", { name: "Создать пакет" }).click();
  await expect(page).toHaveURL(/\/price-list\/packages\/[0-9a-f-]{36}$/);
  const packageUrl = page.url();

  await signOut(page);
  await signUp(page);

  const foreign = await page.goto(packageUrl);

  expect(foreign?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
});
