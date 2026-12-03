import { expect, test } from "@playwright/test";

import { signUp } from "./helpers";

test("account issues a one-time Telegram link code", async ({ page }) => {
  await signUp(page);
  await page.goto("/account");

  await expect(page.getByText("Аккаунт не привязан")).toBeVisible();

  const telegramSwitch = page.getByRole("switch", { name: /Telegram/ });

  await expect(telegramSwitch).toBeDisabled();

  await page.getByRole("button", { name: "Привязать Telegram" }).click();

  await expect(
    page.getByText(/^\/start [A-Z2-9]{5}-[A-Z2-9]{5}$/),
  ).toBeVisible();
  await expect(page.getByText(/Код одноразовый и действует/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Получить новый код" }),
  ).toBeVisible();
});
