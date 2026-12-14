import { expect, test } from "@playwright/test";

import { signUp } from "./helpers";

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
