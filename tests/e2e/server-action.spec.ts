import { expect, test } from "@playwright/test";

/**
 * User flow: click the button, the route's server action runs, the result is
 * rendered. The second case proves the same action works without hydration.
 */

test.describe("server action button", () => {
  test("submits the form and renders the action result", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("status")).toHaveCount(0);

    await page.getByRole("button", { name: "Поздороваться" }).click();

    await expect(page.getByRole("status")).toHaveText("Привет от сервера.");
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("still runs the action through a plain form POST", async ({
      page,
    }) => {
      await page.goto("/");

      await page.getByRole("button", { name: "Поздороваться" }).click();

      await expect(page.getByRole("status")).toHaveText("Привет от сервера.");
    });
  });

  test("rejects an unknown intent", async ({ request }) => {
    const response = await request.post("/?index", {
      form: { intent: "not-a-real-action" },
    });

    expect(response.status()).toBe(400);
  });
});
