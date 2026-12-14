import { expect, test, type Page } from "@playwright/test";

import { fillInlineField, inlineField, openTab, signUp } from "./helpers";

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

test("saves versions, compares line changes and restores without losing history", async ({
  page,
}) => {
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();

  const nameSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Название", "Поклейка обоев");
  await nameSaved;
  const unitSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Единица", "м²");
  await unitSaved;
  const quantitySaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Количество", "10");
  await quantitySaved;
  const itemSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", "1000");
  await itemSaved;
  await expect(page.getByText("10 000 ₽").first()).toBeVisible();

  // The first immutable version is the starting point for the comparison.
  await openTab(page, "Документ");
  await page.getByLabel("Название версии", { exact: true }).fill("До правки");
  await page.getByRole("button", { name: "Сохранить версию" }).click();
  await expect(page.getByText("Версия 1", { exact: true })).toBeVisible();
  await expect(page.getByText("До правки", { exact: true })).toBeVisible();

  // Edit the line: quantity and price both move.
  await openTab(page, "Смета");
  const editQuantitySaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Количество", "12,5");
  await editQuantitySaved;
  const editSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", "1200");
  await editSaved;
  await expect(page.getByText("15 000 ₽").first()).toBeVisible();

  await openTab(page, "Документ");
  await page
    .getByLabel("Название версии", { exact: true })
    .fill("После правки");
  await page.getByRole("button", { name: "Сохранить версию" }).click();
  await expect(page.getByText("Версия 2", { exact: true })).toBeVisible();

  // Compare the two versions: the newest two are preselected.
  await page.getByRole("button", { name: "Сравнить" }).click();

  const comparison = page.getByTestId("revision-comparison");
  await expect(comparison).toBeVisible();
  await expect(comparison.getByText("Изменена", { exact: true })).toBeVisible();
  await expect(comparison.getByText(/Итого по смете/)).toBeVisible();
  await expect(
    comparison.getByText("(+5 000 ₽)", { exact: true }),
  ).toBeVisible();
  await expect(
    comparison.getByText(/Количество: 10 м² → 12,5 м²/),
  ).toBeVisible();

  // Restore the first version. The confirm modal is the only destructive step.
  await page
    .getByRole("button", { name: "Восстановить", exact: true })
    .nth(1)
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Восстановить" }).click();

  await expect(page.getByText("Версия 3", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Восстановление версии 1", { exact: true }),
  ).toBeVisible();
  await openTab(page, "Смета");
  await expect(inlineField(page, "Количество")).toHaveText("10");
  await expect(inlineField(page, "Цена, ₽")).toHaveText("1000");
  await expect(page.getByText("10 000 ₽").first()).toBeVisible();

  // The history is still there after a reload.
  await page.reload();
  await openTab(page, "Документ");
  await expect(page.getByText("Версия 1", { exact: true })).toBeVisible();
  await expect(page.getByText("Версия 2", { exact: true })).toBeVisible();
  await expect(page.getByText("Версия 3", { exact: true })).toBeVisible();
  await openTab(page, "Смета");
  await expect(inlineField(page, "Количество")).toHaveText("10");
});
