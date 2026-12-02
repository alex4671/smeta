import { expect, test } from "@playwright/test";

/**
 * End-to-end smoke tests. These are the tests the verify loop leans on:
 * either the real server renders the page or it does not.
 */

test("home page renders server-side", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Starter");
  await expect(page.getByRole("heading", { name: "Starter" })).toBeVisible();
  await expect(
    page.getByText("React Router с файловыми маршрутами и Mantine."),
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

test("the home page hydrates without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await page.getByRole("heading", { name: "Starter" }).waitFor();

  // Hydration mismatches surface here, not in a unit test.
  expect(errors).toEqual([]);
});
