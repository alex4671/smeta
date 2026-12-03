import { expect, test } from "@playwright/test";

import { businessMonthly, seedSubscription } from "./billing-helpers";
import { signUp } from "./helpers";

/**
 * The integrations page is the owner's gate and credential surface. The e2e
 * suite checks both ends: a free account sees the Business gate, and a
 * Business account creates a key whose plaintext is shown once and then
 * disappears from the page.
 */

test("a free account sees the Business gate", async ({ page }) => {
  await signUp(page);
  await page.goto("/integrations");

  await expect(
    page.getByText("Нужен тариф «Бригада»", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Перейти к тарифам" }),
  ).toBeVisible();
});

test("a business account creates an API key and sees it once", async ({
  page,
}) => {
  const email = await signUp(page);

  seedSubscription(email, {
    planId: businessMonthly.id,
    amountMinor: businessMonthly.amountMinor,
  });

  await page.goto("/integrations");

  await expect(page.getByRole("heading", { name: "Интеграции" })).toBeVisible();

  await page.getByLabel("Название").first().fill("e2e key");
  await page.getByRole("button", { name: "Создать ключ" }).click();

  const keyAlert = page
    .getByRole("alert")
    .filter({ hasText: "Ключ показывается один раз" });

  await expect(keyAlert).toBeVisible();
  // The full value, not the masked prefix the table shows.
  await expect(keyAlert).toContainText(/smeta_sk_[A-Za-z0-9_-]{20,}/);

  await page.reload();

  await expect(page.getByText("Ключ показывается один раз")).toHaveCount(0);
  await expect(page.getByText("e2e key")).toBeVisible();
});
