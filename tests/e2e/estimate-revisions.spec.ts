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

  await page.getByLabel("Название", { exact: true }).fill("Поклейка обоев");
  await page.getByRole("combobox", { name: /Единица/ }).fill("м²");
  await page.getByLabel("Количество", { exact: true }).fill("10");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");

  const itemSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await itemSaved;
  await expect(page.getByText("10 000 ₽").first()).toBeVisible();

  // The first immutable version is the starting point for the comparison.
  await page.getByLabel("Название версии", { exact: true }).fill("До правки");
  await page.getByRole("button", { name: "Сохранить версию" }).click();
  await expect(page.getByText("Версия 1", { exact: true })).toBeVisible();
  await expect(page.getByText("До правки", { exact: true })).toBeVisible();

  // Edit the line: quantity and price both move.
  await page.getByLabel("Количество", { exact: true }).fill("12,5");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1200");

  const editSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await editSaved;
  await expect(page.getByText("15 000 ₽").first()).toBeVisible();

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
  await expect(page.getByLabel("Количество", { exact: true })).toHaveValue(
    "10",
  );
  await expect(page.getByLabel("Цена, ₽", { exact: true })).toHaveValue("1000");
  await expect(page.getByText("10 000 ₽").first()).toBeVisible();

  // The history is still there after a reload.
  await page.reload();
  await expect(page.getByText("Версия 1", { exact: true })).toBeVisible();
  await expect(page.getByText("Версия 2", { exact: true })).toBeVisible();
  await expect(page.getByText("Версия 3", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Количество", { exact: true })).toHaveValue(
    "10",
  );
});
