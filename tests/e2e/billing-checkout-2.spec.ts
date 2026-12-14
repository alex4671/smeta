import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { signUp } from "./helpers";
import { seedSubscription } from "./billing-helpers";

export const DAY_MS = 24 * 60 * 60 * 1000;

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
