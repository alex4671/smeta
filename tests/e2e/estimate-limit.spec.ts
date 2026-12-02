import { expect, test, type Page } from "@playwright/test";

import { seedSubscription } from "./billing-helpers";
import { signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function createEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  return page.url();
}

test("a free account creates three estimates and the fourth is blocked", async ({
  page,
}) => {
  await signUp(page);

  for (let index = 0; index < 3; index += 1) {
    await createEstimate(page);
  }

  await page.goto("/estimates");

  await expect(page.getByRole("link", { name: "Новая смета" })).toHaveCount(3);
  await expect(page.getByText("Достигнут лимит бесплатных смет")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Перейти к тарифу" }),
  ).toHaveAttribute("href", "/billing");

  // The server, not the button, refuses: the fourth attempt stays on the list
  // and no row is created.
  await page.getByRole("button", { name: "Создать смету" }).click();

  await expect(page.getByText("Достигнут лимит бесплатных смет")).toBeVisible();
  await expect(page.getByRole("link", { name: "Новая смета" })).toHaveCount(3);
  // The index action answers on the list URL; React Router marks the index
  // submission with ?index, which is still the same page.
  await expect(page).toHaveURL(/\/estimates(?:\?index)?$/);
});

test("a seeded Pro subscription removes the creation limit", async ({
  page,
}) => {
  const email = await signUp(page);

  seedSubscription(email);

  for (let index = 0; index < 4; index += 1) {
    await createEstimate(page);
  }

  await page.goto("/estimates");

  await expect(page.getByRole("link", { name: "Новая смета" })).toHaveCount(4);
  await expect(page.getByText("Достигнут лимит бесплатных смет")).toHaveCount(
    0,
  );
});
