import { expect, test } from "@playwright/test";

import { signUp } from "./helpers";

/**
 * The public landing: the offer renders without a session, the primary call to
 * action reaches signup, the sample document is a real PDF, and the page fits
 * a 360 px phone without sideways scrolling.
 */

test("landing sells the offer without auth", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/Смета/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: /Смета за 5 минут/,
    }),
  ).toBeVisible();
  await expect(page.getByText("1 990 ₽/мес").first()).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Посмотреть пример PDF/ }),
  ).toHaveAttribute("href", "/smeta-sample.pdf");
});

test("the primary call to action leads to signup", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("link", { name: "Создать смету" }).first().click();

  await expect(page).toHaveURL(/\/signup$/);
  await expect(
    page.getByRole("heading", { name: "Создать аккаунт" }),
  ).toBeVisible();
});

test("a signed-in visitor gets a path to their estimates", async ({ page }) => {
  await signUp(page);
  await page.goto("/");

  await page.getByRole("link", { name: "Мои сметы" }).click();

  await expect(page).toHaveURL(/\/estimates$/);
  await expect(
    page.getByRole("heading", { name: "Сметы", exact: true }),
  ).toBeVisible();
});

test("the sample PDF opens without auth and is a PDF", async ({ request }) => {
  const response = await request.get("/smeta-sample.pdf");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  expect((await response.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("the landing has no horizontal overflow at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByText("1 990 ₽/мес").first()).toBeVisible();
});
