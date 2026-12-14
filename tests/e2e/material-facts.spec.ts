import { expect, test, type Page } from "@playwright/test";

import { inlineField, openTab } from "./helpers";
import { signUpOnPlan } from "./plan-helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

test.setTimeout(120_000);

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function createMaterial(page: Page) {
  await page.goto("/price-list/new");
  await page.locator('select[name="kind"]').selectOption("material");
  await page.getByLabel("Название", { exact: true }).fill("Керамогранит 19");
  await page.getByLabel("Единица", { exact: true }).fill("м²");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");
  await page.getByLabel("Себестоимость, ₽", { exact: true }).fill("400");
  await page.getByRole("button", { name: "Сохранить позицию" }).click();
  await expect(page).toHaveURL(/\/price-list$/);
}

async function createEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page
    .getByLabel("Название сметы", { exact: true })
    .fill("Санузел: расходы");
  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Санузел");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(inlineField(page, "Раздел")).toHaveText("Санузел");

  return estimateUrl;
}

async function insertMaterial(page: Page) {
  await page.locator("summary", { hasText: "Вставить из прайса" }).click();
  await page
    .getByLabel("Поиск по прайсу", { exact: true })
    .fill("Керамогранит 19");
  await page.getByRole("button", { name: "Вставить Керамогранит 19" }).click();
  await expect(inlineField(page, "Название")).toHaveText("Керамогранит 19");
}

async function addFact(
  page: Page,
  estimateUrl: string,
  amount: string,
  supplier: string,
) {
  const panel = page.getByTestId("material-facts-panel");

  await panel.getByLabel("Материал", { exact: true }).selectOption({
    label: "Керамогранит 19 · м²",
  });
  await panel.getByLabel("Сумма расхода", { exact: true }).fill(amount);
  await panel.getByLabel("Поставщик", { exact: true }).fill(supplier);
  await panel
    .getByLabel("Комментарий к расходу", { exact: true })
    .fill("Закупка плитки");

  const saved = waitForSave(page, estimateUrl);
  await panel.getByRole("button", { name: "Записать факт" }).click();
  await saved;
}

test("the owner records material facts, sees a negative margin and the client does not", async ({
  page,
  browser,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  await createMaterial(page);
  const estimateUrl = await createEstimate(page);

  // A standalone material line: 1 m² for the client, 400 ₽ planned cost.
  await insertMaterial(page);

  const summary = page.getByTestId("material-facts-panel");

  await expect(page.getByTestId("estimate-plan-cost")).toHaveText("400 ₽");
  await expect(page.getByTestId("estimate-margin")).toHaveText("600 ₽");

  await openTab(page, "Деньги");
  await expect(summary.getByText("Фактов пока нет.")).toBeVisible();

  // A fact above the plan: 700 ₽ spent, so the margin drops to 300 ₽.
  await addFact(page, estimateUrl, "700", "Факт-Поставщик-19");

  await expect(summary.getByTestId("material-facts-fact")).toHaveText("700 ₽");
  await expect(summary.getByTestId("material-facts-cost")).toHaveText("700 ₽");
  await expect(summary.getByTestId("material-facts-margin")).toHaveText(
    "300 ₽",
  );
  await expect(summary.getByTestId("fact-over-plan")).toBeVisible();

  await openTab(page, "Смета");
  await expect(page.getByTestId("estimate-margin")).toHaveText("300 ₽");

  // A second fact pushes the cost past the client price: the margin turns
  // negative and stays visible without blocking the document.
  await openTab(page, "Деньги");
  await addFact(page, estimateUrl, "500", "Факт-Поставщик-19");

  await expect(summary.getByTestId("material-facts-fact")).toHaveText(
    "1 200 ₽",
  );
  await expect(summary.getByTestId("material-facts-margin")).toHaveText(
    "−200 ₽",
  );
  await expect(summary.getByTestId("margin-negative")).toBeVisible();

  await openTab(page, "Смета");
  await expect(page.getByTestId("estimate-margin")).toHaveText("−200 ₽");

  // The customer sees the material and its price, never the purchase, the
  // supplier or the margin.
  await page.getByRole("button", { name: "Создать ссылку" }).click();
  const sharePath = new URL(
    await page.getByLabel("Ссылка для заказчика", { exact: true }).inputValue(),
  ).pathname;
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  guestPage.setDefaultTimeout(60_000);
  await guestPage.setViewportSize({ width: 375, height: 812 });
  await guestPage.goto(sharePath, { waitUntil: "domcontentloaded" });

  await expect(guestPage.getByText("Керамогранит 19")).toBeVisible();
  await expect(
    guestPage.getByText("1 000 ₽", { exact: true }).first(),
  ).toBeVisible();
  await expect(guestPage.getByText("Факт-Поставщик-19")).toHaveCount(0);
  await expect(guestPage.getByText("Закупка плитки")).toHaveCount(0);
  await expect(guestPage.getByText("Себестоимость")).toHaveCount(0);
  await expect(guestPage.getByText("Маржа")).toHaveCount(0);
  await expect(guestPage.getByText("1 200 ₽")).toHaveCount(0);
  await guest.close();

  // The fact panel is usable at 360 px.
  await page.setViewportSize({ width: 360, height: 800 });
  await openTab(page, "Деньги");
  await summary.scrollIntoViewIfNeeded();
  await expect(summary).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
});
