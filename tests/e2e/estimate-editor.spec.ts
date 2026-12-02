import { expect, test, type Page } from "@playwright/test";

import { signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function createBlankEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();

  await expect(page).toHaveURL(ESTIMATE_URL);
  await expect(
    page.getByRole("heading", { name: "Новая смета" }),
  ).toBeVisible();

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

test("edits meta, sections and items, recomputes the total and survives reload", async ({
  page,
}) => {
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);

  // Document block: each field saves through the meta fetcher.
  await page
    .getByLabel("Название сметы", { exact: true })
    .fill("Ремонт квартиры");
  await page.getByLabel("Номер", { exact: true }).fill("12/2026");
  await page.getByLabel("Дата", { exact: true }).fill("2026-12-02");
  await page.getByLabel("Действует до", { exact: true }).fill("2027-01-15");
  await page.getByLabel("Заказчик", { exact: true }).fill("Иван Петров");
  await page
    .getByLabel("Телефон заказчика", { exact: true })
    .fill("+7 900 000-00-00");
  await page.getByLabel("Объект", { exact: true }).fill("Квартира на Ленина");
  await page.getByLabel("Адрес", { exact: true }).fill("ул. Ленина, 1");
  await page
    .getByLabel("Примечание", { exact: true })
    .fill("Цены действительны две недели.");

  const metaSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Примечание", { exact: true }).blur();
  await metaSaved;
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();

  // A section is created by name, then an empty line is added to it.
  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }),
  ).toHaveValue("Работы");

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  await expect(
    page.getByRole("textbox", { name: "Название", exact: true }),
  ).toBeVisible();

  await page.getByLabel("Название", { exact: true }).fill("Поклейка обоев");
  await page.getByRole("combobox", { name: /Единица/ }).fill("м²");
  await page.getByLabel("Количество", { exact: true }).fill("12,5");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");

  const itemSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await itemSaved;
  await expect(page.getByText("12 500 ₽").first()).toBeVisible();

  // The discount applies once to the subtotal: 10% of 12 500 is 1 250.
  await page
    .getByLabel("Что применить", { exact: true })
    .selectOption("discount");
  await page.getByLabel("Процент", { exact: true }).fill("10");

  const discountSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Процент", { exact: true }).blur();
  await discountSaved;
  await expect(page.getByText("11 250 ₽").first()).toBeVisible();

  // Reload re-reads the stored rows; the total must match the screen before it.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();
  await expect(page.getByLabel("Номер", { exact: true })).toHaveValue(
    "12/2026",
  );
  await expect(page.getByLabel("Заказчик", { exact: true })).toHaveValue(
    "Иван Петров",
  );
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }),
  ).toHaveValue("Работы");
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue(
    "Поклейка обоев",
  );
  await expect(page.getByLabel("Количество", { exact: true })).toHaveValue(
    "12,5",
  );
  await expect(page.getByLabel("Цена, ₽", { exact: true })).toHaveValue("1000");
  await expect(page.getByText("11 250 ₽").first()).toBeVisible();

  // Duplicating copies the document fields, the section and the line.
  await page.getByRole("button", { name: "Дублировать смету" }).click();
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры (копия)" }),
  ).toBeVisible();
  expect(page.url()).not.toBe(estimateUrl);
  await expect(page.getByLabel("Заказчик", { exact: true })).toHaveValue(
    "Иван Петров",
  );
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }),
  ).toHaveValue("Работы");
  await expect(
    page.getByRole("textbox", { name: "Название", exact: true }),
  ).toHaveValue("Поклейка обоев");
  await expect(page.getByText("11 250 ₽").first()).toBeVisible();
});

test("waits for an in-flight item save before PDF and duplicate", async ({
  page,
}) => {
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);

  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();

  let releaseSave!: () => void;
  const heldSave = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });

  await page.route("**/estimates/*", async (route) => {
    const request = route.request();

    if (
      request.method() === "POST" &&
      (request.postData() ?? "").includes("save-item")
    ) {
      await heldSave;
    }

    await route.continue();
  });

  const saveStarted = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().startsWith(estimateUrl) &&
      (request.postData() ?? "").includes("save-item"),
  );

  await page
    .getByLabel("Название", { exact: true })
    .fill("Позиция на проверке");
  await page.getByLabel("Название", { exact: true }).blur();
  await saveStarted;

  const pdf = page.getByRole("link", { name: "Скачать PDF" });
  const duplicate = page.getByRole("button", { name: "Дублировать смету" });

  await expect(duplicate).toBeDisabled();
  await expect(pdf).toHaveAttribute("aria-disabled", "true");
  await expect(
    page.getByText("Сохраняем изменения — подождите немного."),
  ).toBeVisible();

  releaseSave();

  await expect(duplicate).toBeEnabled();
  await expect(pdf).not.toHaveAttribute("aria-disabled", "true");
  await page.unroute("**/estimates/*");
});

test("stays usable on a narrow screen without horizontal scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);

  const longSection =
    "Черновые работы в большой квартире с длинным названием раздела";
  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill(longSection);
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();

  await page
    .getByLabel("Название", { exact: true })
    .fill(
      "Поклейка обоев с выравниванием стен и подготовкой поверхности под покраску",
    );
  await page.getByLabel("Количество", { exact: true }).fill("12,5");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");

  const saved = waitForSave(page, estimateUrl);
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await saved;

  await expect(page.getByText("12 500 ₽").first()).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }),
  ).toHaveValue(longSection);

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  const quantity = page.getByLabel("Количество", { exact: true });
  await expect(quantity).toHaveAttribute("inputmode", "decimal");

  const quantityHeight = await quantity.evaluate(
    (element) => element.getBoundingClientRect().height,
  );
  expect(quantityHeight).toBeGreaterThanOrEqual(44);

  const actionHeight = await page
    .getByRole("button", { name: "Переместить позицию выше" })
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(actionHeight).toBeGreaterThanOrEqual(44);

  // An empty section is a normal state, not a broken layout.
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  const sectionInputs = page.getByRole("textbox", {
    name: "Раздел",
    exact: true,
  });
  await expect(sectionInputs).toHaveCount(2);
  await expect(sectionInputs.nth(1)).toHaveValue("Новый раздел");
  await expect(
    page.getByText("В разделе пока нет позиций", { exact: false }),
  ).toBeVisible();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("saves the meta block and a line with a plain POST", async ({
    page,
  }) => {
    await signUp(page);
    await createBlankEstimate(page);

    await page
      .getByLabel("Название сметы", { exact: true })
      .fill("Смета без JS");
    await page.getByRole("button", { name: "Сохранить реквизиты" }).click();
    await expect(
      page.getByRole("heading", { name: "Смета без JS" }),
    ).toBeVisible();

    await page
      .getByLabel("Название нового раздела", { exact: true })
      .fill("Работы");
    await page.getByRole("button", { name: "Добавить раздел" }).click();
    await page.getByRole("button", { name: "Добавить позицию" }).click();

    await page.getByLabel("Название", { exact: true }).fill("Поклейка обоев");
    await page.getByRole("combobox", { name: /Единица/ }).fill("м²");
    await page.getByLabel("Количество", { exact: true }).fill("12,5");
    await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");
    await page.getByRole("button", { name: "Сохранить позицию" }).click();

    await expect(page.getByText("12 500 ₽").first()).toBeVisible();
    await expect(page.getByLabel("Название", { exact: true })).toHaveValue(
      "Поклейка обоев",
    );

    // The percent field is always in the markup, so a plain POST can set a
    // discount even though no React state ever opened it.
    await page
      .getByLabel("Что применить", { exact: true })
      .selectOption("discount");
    await page.getByLabel("Процент", { exact: true }).fill("10");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();

    await expect(page.getByText("11 250 ₽").first()).toBeVisible();
  });
});
