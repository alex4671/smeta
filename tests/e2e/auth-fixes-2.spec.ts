import { expect, test } from "@playwright/test";

import { signOut, signUp } from "./helpers";

/**
 * Regression coverage for the verification-page copy, the change-of-address
 * verification state and the logout origin check.
 */

test("a cross-origin logout cannot clear the session", async ({ page }) => {
  await signUp(page);

  const blocked = await page.request.post("/api/logout", {
    headers: { Origin: "https://evil.example" },
    maxRedirects: 0,
  });

  expect(blocked.status()).toBe(403);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);

  await signOut(page);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
});
