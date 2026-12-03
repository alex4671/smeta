import { expect, test } from "@playwright/test";

/**
 * End-to-end smoke tests. These are the tests the verify loop leans on:
 * either the real server renders the page or it does not.
 */

test("landing page renders server-side", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/Смета/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: /Смета, которую заказчик согласует и оплатит/,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Соберите смету и отправьте ссылку. Заказчик откроет её на телефоне, согласует и увидит сумму.",
    ),
  ).toBeVisible();
});

test("unknown routes return a real 404", async ({ page }) => {
  const response = await page.goto("/this-route-does-not-exist");

  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
  await expect(
    page.getByText("Запрошенная страница не найдена."),
  ).toBeVisible();
});

test("the landing hydrates without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await page.getByRole("heading", { level: 1 }).waitFor();

  // Hydration mismatches surface here, not in a unit test.
  expect(errors).toEqual([]);
});
