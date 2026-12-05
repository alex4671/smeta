import { expect, test } from "@playwright/test";

import { planTiers } from "../../app/lib/billing/plans.server";
import { signUp } from "./helpers";

/**
 * The public landing: the offer renders without a session, the price table is
 * derived from the billing catalogue, the demo is reachable without
 * registration, the sample document is a real PDF, and the page fits a 360 px
 * phone without sideways scrolling.
 */

const TIERS = planTiers({ annualEnabled: true });

test("landing sells the money cycle without auth", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/Смета/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: /Смета и КП для ремонта/i,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Попробовать демо" }).first(),
  ).toHaveAttribute("href", "/demo");
  await expect(
    page.getByRole("link", { name: /Посмотреть пример PDF/ }),
  ).toHaveAttribute("href", "/smeta-sample.pdf");
});

test("the price table comes from the billing catalogue", async ({ page }) => {
  await page.goto("/");

  // Five tiers: the free entry plus every sellable paid tier.
  await expect(page.getByTestId("plan-free")).toBeVisible();
  await expect(page.getByTestId("plan-free")).toContainText("0 ₽");

  for (const tier of TIERS) {
    const card = page.getByTestId("plan-" + tier.tier);

    await expect(card).toBeVisible();
    await expect(card).toContainText(tier.name);
    await expect(card).toContainText(tier.monthly.priceLabel);

    if (tier.annual) {
      await expect(card).toContainText(tier.annual.priceLabel);
    }
  }
});

test("the landing shows a public page example and a real PDF", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.getByTestId("public-page-example")).toBeVisible();
  await expect(page.getByTestId("example-total")).toContainText("₽");
  await expect(
    page.getByTestId("public-page-example").getByRole("link", {
      name: "Скачать PDF",
    }),
  ).toHaveAttribute("href", "/smeta-sample.pdf");
});

test("the demo opens without registration", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("link", { name: "Попробовать демо" }).first().click();

  await expect(page).toHaveURL(/\/demo$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Демо-редактор сметы" }),
  ).toBeVisible();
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
  await expect(
    page.getByRole("link", { name: "Попробовать демо" }).first(),
  ).toBeVisible();

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByTestId("plan-free")).toContainText("0 ₽");
  await expect(page.getByTestId("plan-business")).toContainText("6 990 ₽");
});
