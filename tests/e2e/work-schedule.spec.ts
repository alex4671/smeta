import { expect, test, type Page } from "@playwright/test";

import { signUpOnPlan } from "./plan-helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function createEstimateWithLine(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page.getByLabel("Название сметы", { exact: true }).fill("Ремонт кухни");
  await page.getByLabel("Заказчик", { exact: true }).fill("Иван Петров");
  const metaSaved = waitForAction(page, estimateUrl, "save-meta");
  await page.getByLabel("Заказчик", { exact: true }).blur();
  await metaSaved;

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  const sectionAdded = waitForAction(page, estimateUrl, "add-section");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await sectionAdded;

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  // The schedule form also has a "Название" field, so the line is selected by
  // its own input name rather than by a page-wide label.
  const itemName = page
    .locator('form[data-draft-key^="item:"] input[name="name"]')
    .first();
  const nameSaved = waitForAction(page, estimateUrl, "save-item");
  await itemName.fill("Поклейка обоев");
  await itemName.press("Tab");
  await nameSaved;
  await expect(itemName).toHaveValue("Поклейка обоев");
  await page.getByRole("combobox", { name: /Единица/ }).fill("м²");
  await page.getByLabel("Количество", { exact: true }).fill("12,5");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");
  const itemSaved = waitForAction(page, estimateUrl, "save-item");
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await itemSaved;

  return estimateUrl;
}

function waitForAction(page: Page, estimateUrl: string, intent: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes(intent) &&
      response.status() < 500,
  );
}

function taskRow(page: Page, title: string) {
  return page.getByTestId("schedule-task-row").filter({
    has: page.locator('[data-testid="schedule-task-title"]', {
      hasText: title,
    }),
  });
}

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

/** A UTC day relative to today, so stage dates never expire. */
function isoDayOffset(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

test("schedule stages, dependencies, act completion and client visibility", async ({
  page,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  const estimateUrl = await createEstimateWithLine(page);
  const panel = page.getByTestId("schedule-panel");
  const newForm = page.getByTestId("schedule-new-task-form");

  await panel.scrollIntoViewIfNeeded();

  // First stage: visible to the customer, no predecessor yet.
  await newForm.getByLabel("Название этапа", { exact: true }).fill("Демонтаж");
  await newForm.getByLabel("Начало", { exact: true }).fill(isoDayOffset(-2));
  await newForm.getByLabel("Срок", { exact: true }).fill(isoDayOffset(5));
  await newForm.getByLabel("Напоминание", { exact: true }).selectOption("1");
  const firstAdded = waitForAction(page, estimateUrl, "add-schedule-task");
  await newForm.getByRole("button", { name: "Добавить этап работ" }).click();
  await firstAdded;

  await expect(page.getByTestId("schedule-task-row")).toHaveCount(1);

  // Second stage waits for the first one.
  await newForm
    .getByLabel("Название этапа", { exact: true })
    .fill("Штукатурка");
  await newForm.getByLabel("Начало", { exact: true }).fill("2027-01-01");
  await newForm.getByLabel("Срок", { exact: true }).fill("2030-12-31");
  await newForm.getByLabel("Демонтаж", { exact: true }).check();
  const secondAdded = waitForAction(page, estimateUrl, "add-schedule-task");
  await newForm.getByRole("button", { name: "Добавить этап работ" }).click();
  await secondAdded;

  await expect(page.getByTestId("schedule-task-row")).toHaveCount(2);
  await expect(page.getByTestId("schedule-blocked")).toHaveText("1");
  await expect(
    taskRow(page, "Штукатурка").getByTestId("schedule-task-phase"),
  ).toHaveText("Ждёт предыдущий этап");

  // An internal, overdue stage: it must not reach the customer.
  await newForm
    .getByLabel("Название этапа", { exact: true })
    .fill("Закупка материалов");
  await newForm.getByLabel("Начало", { exact: true }).fill("2020-01-01");
  await newForm.getByLabel("Срок", { exact: true }).fill("2020-01-02");
  await newForm
    .getByLabel("Внутренняя заметка", { exact: true })
    .fill("Проверить поставщика, клиенту не показывать");
  await newForm.getByLabel("Показывать заказчику", { exact: true }).uncheck();
  const thirdAdded = waitForAction(page, estimateUrl, "add-schedule-task");
  await newForm.getByRole("button", { name: "Добавить этап работ" }).click();
  await thirdAdded;

  await expect(page.getByTestId("schedule-task-row")).toHaveCount(3);
  await expect(page.getByTestId("schedule-overdue")).toHaveText("1");
  await expect(
    taskRow(page, "Закупка материалов").getByTestId("schedule-task-phase"),
  ).toHaveText("Просрочен");

  // Issue an act, then close the first stage with that act.
  await page.getByTestId("acts-panel").scrollIntoViewIfNeeded();
  await page.getByLabel("Начало периода", { exact: true }).fill("2026-12-01");
  await page.getByLabel("Конец периода", { exact: true }).fill("2026-12-05");
  await page.getByLabel("Факт: Поклейка обоев").fill("2,5");
  const issued = waitForAction(page, estimateUrl, "issue-act");
  await page.getByRole("button", { name: "Сформировать акт" }).click();
  await issued;

  const actNumber = (await page
    .getByTestId("act-number")
    .first()
    .textContent())!;

  await panel.scrollIntoViewIfNeeded();
  const firstRow = taskRow(page, "Демонтаж");
  await firstRow.getByLabel("Акт", { exact: true }).selectOption({
    label: actNumber,
  });
  const completed = waitForAction(page, estimateUrl, "complete-schedule-task");
  await firstRow.getByRole("button", { name: "Отметить выполненным" }).click();
  await completed;

  await expect(firstRow.getByTestId("schedule-task-phase")).toHaveText(
    "Выполнен",
  );
  await expect(firstRow).toContainText("Закрыт актом " + actNumber);
  await expect(page.getByTestId("schedule-done")).toHaveText("1");
  await expect(page.getByTestId("schedule-blocked")).toHaveText("0");
  await expect(
    taskRow(page, "Штукатурка").getByTestId("schedule-task-phase"),
  ).toHaveText("Запланирован");

  // The customer sees the visible stages, not the internal task or note.
  await page.getByTestId("schedule-panel").scrollIntoViewIfNeeded();
  const shareUrl = await page
    .getByLabel("Ссылка для заказчика", { exact: true })
    .inputValue();

  expect(shareUrl).toMatch(/\/s\/v2\./);

  const share = new URL(shareUrl);

  await page.goto(share.pathname + share.search);
  await expect(page.getByTestId("public-schedule")).toBeVisible();
  await expect(page.getByTestId("public-schedule-task")).toHaveCount(2);
  await expect(page.getByTestId("public-schedule")).toContainText("Демонтаж");
  await expect(page.getByTestId("public-schedule")).toContainText("Штукатурка");
  await expect(page.getByTestId("public-schedule")).not.toContainText(
    "Закупка материалов",
  );
  await expect(page.getByTestId("public-schedule")).not.toContainText(
    "Проверить поставщика",
  );
  await expect(page.getByTestId("public-progress-percent")).toHaveText("20%");

  // Readable from a 360 px phone without horizontal scrolling.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  await expect(page.getByTestId("public-schedule")).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
});
