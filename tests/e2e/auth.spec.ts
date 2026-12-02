import { expect, test } from "@playwright/test";

/**
 * Real authentication flow against the production build: the dashboard is
 * gated, sign-up creates a session, sign-out clears it, and login restores it.
 */

test("the landing sends signed-out visitors to login", async ({ page }) => {
  await page.goto("/");

  // The landing's header now offers "Войти" / "Создать смету"; the old
  // "Перейти в панель управления" link disappeared with the landing rewrite.
  await page.getByRole("link", { name: "Войти" }).click();

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Вход" })).toBeVisible();
});

test("sign up, see the dashboard, sign out, then sign in again", async ({
  page,
}) => {
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  const password = "password123";

  await page.goto("/signup");
  await page.getByLabel("Имя").fill("Ada Lovelace");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(password);
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.getByRole("heading", { name: "Добро пожаловать, Ada Lovelace" }),
  ).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();

  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(password);
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText(email)).toBeVisible();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("signs up without a name through a plain form POST", async ({
    page,
  }) => {
    const email = `e2e-${crypto.randomUUID()}@example.com`;

    await page.goto("/signup");
    await page.getByLabel("Электронная почта").fill(email);
    await page
      .getByRole("textbox", { name: "Пароль", exact: true })
      .fill("password123");
    await page.locator('input[name="consent"]').check();
    await page.getByRole("button", { name: "Создать аккаунт" }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(
      page.getByRole("heading", { name: "Добро пожаловать, Аноним" }),
    ).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();
  });
});

test("validation errors render without creating an account", async ({
  page,
}) => {
  await page.goto("/signup");
  await page.getByLabel("Имя").fill("Ada Lovelace");
  await page
    .getByLabel("Электронная почта")
    .fill(`e2e-${crypto.randomUUID()}@example.com`);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill("short");
  await page.locator('input[name="consent"]').check();

  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await expect(
    page.getByText("Используйте не менее 8 символов."),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/signup$/);
});
