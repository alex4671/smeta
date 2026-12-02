import { expect, test } from "@playwright/test";

import { signUp } from "./helpers";

/**
 * The legal surface must be reachable without an account, linked from both
 * public and signed-in shells, and never silently accept a payment the payer
 * did not consent to.
 */

const LEGAL_PAGES = [
  ["/legal", "Юридические документы"],
  ["/legal/offer", "Публичная оферта"],
  ["/legal/privacy", "Политика обработки персональных данных"],
  ["/legal/refunds", "Правила возврата"],
  [
    "/legal/consents/personal-data",
    "Согласие на обработку персональных данных",
  ],
  [
    "/legal/consents/autopayment",
    "Согласие на автоматические регулярные платежи",
  ],
] as const;

for (const [path, heading] of LEGAL_PAGES) {
  test(`${path} opens without a session and is noindex`, async ({ page }) => {
    const response = await page.goto(path);

    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();
    await expect(
      page.getByText("Черновик: нужна проверка юристом"),
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });
}

test("the landing footer links to the privacy policy", async ({ page }) => {
  await page.goto("/");

  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Политика конфиденциальности" })
    .click();

  await expect(page).toHaveURL(/\/legal\/privacy$/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Политика обработки персональных данных",
    }),
  ).toBeVisible();
});

test("the signed-in shell keeps the legal links", async ({ page }) => {
  await signUp(page);

  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Публичная оферта" })
    .click();

  await expect(page).toHaveURL(/\/legal\/offer$/);
});

test("the signup consent starts unticked and blocks the form", async ({
  page,
}) => {
  await page.goto("/signup");

  const consent = page.locator('input[name="consent"]');

  await expect(consent).not.toBeChecked();
  await expect(page.getByText(/Версия документов:/)).toBeVisible();

  await page.getByLabel("Имя").fill("Ada Lovelace");
  await page
    .getByLabel("Электронная почта")
    .fill(`e2e-${crypto.randomUUID()}@example.com`);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill("password123");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await expect(page).toHaveURL(/\/signup$/);
});

test("checkout refuses to start without the consent checkbox", async ({
  page,
}) => {
  await signUp(page);
  await page.goto("/billing");

  const consent = page.locator('input[name="consent"]');

  await expect(consent).not.toBeChecked();
  await page.getByRole("button", { name: "Перейти к оплате" }).click();

  await expect(page.getByRole("alert")).toContainText(/флажок/i);
  await expect(page).toHaveURL(/\/billing(\?index)?$/);
});

test("the offer stays readable at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/legal/offer");

  await expect(
    page.getByRole("heading", { level: 1, name: "Публичная оферта" }),
  ).toBeVisible();

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);
});

test("the account export is a real JSON attachment", async ({ page }) => {
  await signUp(page);
  await page.goto("/account");

  await expect(
    page.getByRole("link", { name: "Скачать данные (JSON)" }),
  ).toBeVisible();

  const response = await page.request.get("/account/export");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/json");
  expect(response.headers()["content-disposition"]).toContain("attachment");

  const payload = await response.json();

  expect(payload).toMatchObject({ format: "smeta-account-export" });
  expect(payload.billing.consents.length).toBeGreaterThan(0);
});
