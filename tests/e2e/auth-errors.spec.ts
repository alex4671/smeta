import { expect, test } from "@playwright/test";

import { signOut, signUp, PASSWORD } from "./helpers";

test("a duplicate email offers sign-in instead", async ({ page }) => {
  const email = await signUp(page);
  await signOut(page);

  await page.goto("/signup");
  await page.getByLabel("Имя").fill("Ada Again");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Войти в аккаунт" }),
  ).toBeVisible();
});

test("a wrong password stays on the login page with an error", async ({
  page,
}) => {
  const email = await signUp(page);
  await signOut(page);

  await page.goto("/login");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill("definitely-not-the-password");
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("alert")).toContainText(/неверн/i);
});

test("a signed-in visitor is sent from login to the dashboard", async ({
  page,
}) => {
  await signUp(page);

  await page.goto("/login");

  await expect(page).toHaveURL(/\/dashboard$/);
});

test("a signed-in visitor is sent from signup to the dashboard", async ({
  page,
}) => {
  await signUp(page);

  await page.goto("/signup");

  await expect(page).toHaveURL(/\/dashboard$/);
});

test("a signed-in visitor can still open a recovery link", async ({ page }) => {
  await signUp(page);

  await page.goto("/forgot-password");

  // Recovery is deliberately outside the guest-only layout.
  await expect(
    page.getByRole("heading", { name: "Забыли пароль?" }),
  ).toBeVisible();
});
