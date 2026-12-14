import { expect, test, type Page } from "@playwright/test";

import { signOut, signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function createBlankEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();

  await expect(page).toHaveURL(ESTIMATE_URL);
  await expect(
    page.getByRole("heading", { name: "Новая смета" }),
  ).toBeVisible();
  // The editor shows the client total, the internal cost and the margin; the
  // summary's client total is the element under test.
  await expect(page.getByTestId("estimate-client-total")).toHaveText("0 ₽");

  return page.url();
}

test("redirects a guest from /estimates to the login page", async ({
  page,
}) => {
  await page.goto("/estimates");

  await expect(page).toHaveURL(/\/login$/);
});

test("creates a blank estimate and shows it in the list", async ({ page }) => {
  await signUp(page);

  await page.getByRole("link", { name: "Сметы" }).click();
  await expect(page).toHaveURL(/\/estimates$/);
  await expect(page).toHaveTitle("Сметы – Смета");
  await expect(page.getByRole("heading", { name: "Сметы" })).toBeVisible();
  await expect(page.getByText("Пока нет смет")).toBeVisible();

  await createBlankEstimate(page);

  await page.goto("/estimates");
  await expect(page.getByRole("link", { name: "Новая смета" })).toBeVisible();
  await expect(page.getByText("0 ₽")).toBeVisible();
});

test("requires confirmation before deleting an estimate", async ({ page }) => {
  await signUp(page);
  await createBlankEstimate(page);

  await page.getByRole("button", { name: "Действия со сметой" }).click();
  await page.getByRole("menuitem", { name: "К списку" }).click();
  await expect(page).toHaveURL(/\/estimates$/);

  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Удалить смету?")).toBeVisible();

  // Cancelling keeps the estimate, so the destructive action is not a stray
  // click away from the list.
  await page.getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByRole("link", { name: "Новая смета" })).toBeVisible();

  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await page.getByRole("button", { name: "Удалить навсегда" }).click();

  await expect(page.getByText("Смета удалена.")).toBeVisible();
  await expect(page.getByText("Пока нет смет")).toBeVisible();
  await expect(page.getByRole("link", { name: "Новая смета" })).toHaveCount(0);
});

test("answers a foreign or unknown estimate with 404", async ({ page }) => {
  await signUp(page);
  const foreignEstimateUrl = await createBlankEstimate(page);

  await signOut(page);
  await signUp(page);

  // The second account's list is empty, and the first account's estimate is
  // indistinguishable from a URL that never existed.
  await page.goto("/estimates");
  await expect(page.getByText("Пока нет смет")).toBeVisible();

  const foreign = await page.goto(foreignEstimateUrl);

  expect(foreign?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
  await expect(
    page.getByText("Запрошенная страница не найдена."),
  ).toBeVisible();

  const unknown = await page.goto("/estimates/missing-estimate");

  expect(unknown?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
});
