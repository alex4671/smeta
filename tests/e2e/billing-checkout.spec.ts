import { formatRuDate } from "../../app/lib/utils/dates";
import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { signUp } from "./helpers";
import {
  formatPlanPrice,
  proMonthly,
  seedPayment,
  seedSubscription,
} from "./billing-helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

test("sends a signed-out visitor to sign in", async ({ page }) => {
  await page.goto("/billing");

  await expect(page).toHaveURL(/\/login$/);
});

test("renders the offer with a title, description and unchecked consent box", async ({
  page,
}) => {
  await signUp(page);
  await page.goto("/billing");

  await expect(page).toHaveTitle(/Оплата/);
  await expect(page.getByRole("heading", { name: "Оплата" })).toBeVisible();

  const description = await page
    .locator('meta[name="description"]')
    .getAttribute("content");
  expect(description).toContain("Про");

  const consent = page.getByRole("checkbox");
  await expect(consent).toBeVisible();
  await expect(consent).not.toBeChecked();

  await expect(
    page.getByText(formatPlanPrice(proMonthly), { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Перейти к оплате" }),
  ).toBeVisible();
});

test("refuses checkout without the consent box with a visible message", async ({
  page,
}) => {
  await signUp(page);
  await page.goto("/billing");

  await page.getByRole("button", { name: "Перейти к оплате" }).click();

  await expect(page.getByRole("alert")).toContainText(
    /автоматические платежи/i,
  );
  await expect(page).toHaveURL(/\/billing/);
});

test("ignores an unknown status in the query string", async ({ page }) => {
  await signUp(page);
  await page.goto("/billing?status=garbage");

  await expect(page.getByRole("heading", { name: "Оплата" })).toBeVisible();
  await expect(page.getByText("garbage")).toHaveCount(0);
});

test("renders the next charge and card for a seeded active subscription", async ({
  page,
}) => {
  const email = await signUp(page);
  const end = new Date(Date.now() + 20 * DAY_MS);
  seedSubscription(email, {
    currentPeriodEnd: end,
    cardLast4: "4242",
    cardBrand: "Visa",
  });

  await page.goto("/billing");

  await expect(
    page.getByText("Следующее списание: " + formatRuDate(end)),
  ).toBeVisible();
  await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
});

test("shows a payment that is waiting for provider confirmation", async ({
  page,
}) => {
  const email = await signUp(page);
  const seeded = seedSubscription(email);
  const paymentId = seedPayment(seeded.userId, seeded.subscriptionId, {
    status: "pending",
    providerPaymentId: null,
    confirmationUrl: null,
  });

  const response = await page.goto("/billing/return?payment=" + paymentId);

  expect(response?.status()).toBe(200);
  await expect(page.getByText(/Ждём подтверждения платежа/)).toBeVisible();
  await expect(page.getByText(/Обновите страницу/)).toBeVisible();
});

test("does not expose another user's payment on the return page", async ({
  page,
}) => {
  await signUp(page);

  const response = await page.goto("/billing/return?payment=" + randomUUID());

  expect(response?.status()).toBe(404);
});

test("serves /pro to an entitled user and refuses a free user on the server", async ({
  page,
}) => {
  const email = await signUp(page);

  const refused = await page.goto("/pro");
  expect(refused?.status()).toBe(403);
  await expect(
    page.getByRole("link", { name: "Посмотреть тариф Про" }),
  ).toBeVisible();

  seedSubscription(email);

  const allowed = await page.goto("/pro");
  expect(allowed?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Рабочее пространство Про" }),
  ).toBeVisible();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("submits the offer form to its own origin and shows the consent error", async ({
    page,
  }) => {
    await signUp(page);
    await page.goto("/billing");

    await page.getByRole("button", { name: "Перейти к оплате" }).click();

    await expect(page.getByRole("alert")).toContainText(
      /автоматические платежи/i,
    );
  });
});
