import { expect, test, type Locator, type Page } from "@playwright/test";

import { fillInlineField, inlineField, openTab, signUp } from "./helpers";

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

/**
 * The phone summary is fixed at the bottom and can cover a control that
 * Playwright scrolls to the nearest edge, so the test centres it first.
 */
async function clickCentered(locator: Locator): Promise<void> {
  await locator.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  await locator.click();
}

test("edits meta, sections and items, recomputes the total and survives reload", async ({
  page,
}) => {
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);

  // Document block: each field saves through the meta fetcher.
  await openTab(page, "Документ");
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
  await openTab(page, "Смета");
  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(inlineField(page, "Раздел")).toHaveText("Работы");

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  await expect(inlineField(page, "Название").first()).toBeVisible();

  await fillInlineField(page, "Название", "Поклейка обоев");
  await fillInlineField(page, "Единица", "м²");
  await fillInlineField(page, "Количество", "12,5");

  const itemSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", "1000");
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
  await openTab(page, "Документ");
  await expect(page.getByLabel("Номер", { exact: true })).toHaveValue(
    "12/2026",
  );
  await expect(page.getByLabel("Заказчик", { exact: true })).toHaveValue(
    "Иван Петров",
  );

  await openTab(page, "Смета");
  await expect(inlineField(page, "Раздел")).toHaveText("Работы");
  await expect(inlineField(page, "Название")).toHaveText("Поклейка обоев");
  await expect(inlineField(page, "Количество")).toHaveText("12,5");
  await expect(inlineField(page, "Цена, ₽")).toHaveText("1000");
  await expect(page.getByText("11 250 ₽").first()).toBeVisible();

  // Duplicating copies the document fields, the section and the line.
  await page.getByRole("button", { name: "Дублировать смету" }).click();
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры (копия)" }),
  ).toBeVisible();
  expect(page.url()).not.toBe(estimateUrl);
  await openTab(page, "Документ");
  await expect(page.getByLabel("Заказчик", { exact: true })).toHaveValue(
    "Иван Петров",
  );
  await openTab(page, "Смета");
  await expect(inlineField(page, "Раздел")).toHaveText("Работы");
  await expect(inlineField(page, "Название")).toHaveText("Поклейка обоев");
  await expect(page.getByText("11 250 ₽").first()).toBeVisible();
});

test("переключает раздел сметы через адрес и переживает перезагрузку", async ({
  page,
}) => {
  await signUp(page);
  await createBlankEstimate(page);
  await page.waitForLoadState("networkidle");

  // A tab is view state the address bar owns: the click has to reach the URL
  // and swap the panel without asking the server for the estimate again.
  // React Router commits a navigation only after the matched loaders answer,
  // so a round-trip leaves the click with no visible effect until it lands.
  const dataRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(".data")) dataRequests.push(request.url());
  });

  await openTab(page, "Деньги");
  await expect(page).toHaveURL(/\/estimates\/[0-9a-f-]{36}\?tab=money$/);
  await expect(page.locator(".estimate-tab[data-active]")).toHaveText("Деньги");
  await expect(page.getByTestId("payments-panel")).toBeVisible();
  await expect(page.locator("#share-link")).toHaveCount(0);

  // A reload reads the tab back from the address bar.
  await page.reload();
  await expect(page.locator(".estimate-tab[data-active]")).toHaveText("Деньги");
  await expect(page.getByTestId("payments-panel")).toBeVisible();
  await expect(page.locator("#share-link")).toHaveCount(0);

  // The default tab keeps a clean address and brings its own panel back.
  await openTab(page, "Смета");
  await expect(page).not.toHaveURL(/tab=/);
  await expect(page.locator(".estimate-tab[data-active]")).toHaveText("Смета");
  await expect(page.locator("#share-link")).toBeVisible();
  await expect(page.getByTestId("payments-panel")).toHaveCount(0);

  expect(dataRequests).toEqual([]);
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

  await fillInlineField(page, "Название", "Позиция на проверке");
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
  await clickCentered(page.getByRole("button", { name: "Добавить позицию" }));

  await fillInlineField(
    page,
    "Название",
    "Поклейка обоев с выравниванием стен и подготовкой поверхности под покраску",
  );
  await fillInlineField(page, "Количество", "12,5");

  const saved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", "1000");
  await saved;

  await expect(page.getByText("12 500 ₽").first()).toBeVisible();
  await expect(inlineField(page, "Раздел")).toHaveText(longSection);

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // A finger has to hit the field and the row actions without aiming.
  const quantityHeight = await inlineField(page, "Количество").evaluate(
    (element) => element.getBoundingClientRect().height,
  );
  expect(quantityHeight).toBeGreaterThanOrEqual(44);

  const actionHeight = await page
    .getByRole("button", { name: "Переместить позицию выше" })
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(actionHeight).toBeGreaterThanOrEqual(44);

  // An empty section is a normal state, not a broken layout.
  await clickCentered(page.getByRole("button", { name: "Добавить раздел" }));
  const sections = page.getByRole("button", { name: "Раздел", exact: true });
  await expect(sections).toHaveCount(2);
  await expect(sections.nth(1)).toHaveText("Новый раздел");
  await expect(
    page.getByText("В разделе пока нет позиций", { exact: false }),
  ).toBeVisible();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("renders the estimate read-only", async ({ page }) => {
    await signUp(page);
    await createBlankEstimate(page);

    // Inline editing is a JavaScript feature; the document itself is still
    // server-rendered and readable.
    await expect(
      page.getByRole("heading", { name: "Новая смета" }),
    ).toBeVisible();
    await expect(page.getByText("Итого клиенту")).toBeVisible();
  });
});
