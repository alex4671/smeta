import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { PASSWORD, signUp, userIdFor } from "./helpers";

const OWNER_EMAIL = "analytics-owner@example.com";

/**
 * The analytics allowlist is fixed by playwright.config.ts, so this suite uses
 * that address instead of the random one the shared helper picks.
 */
async function signUpAsOwner(page: Page): Promise<string> {
  const third = Math.floor(Math.random() * 256);
  const fourth = Math.floor(Math.random() * 256);

  await page.context().setExtraHTTPHeaders({
    "x-forwarded-for": `198.51.${third}.${fourth}`,
  });
  await page.goto("/signup");
  await page.getByLabel("Имя").fill("Owner");
  await page.getByLabel("Электронная почта").fill(OWNER_EMAIL);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);

  return OWNER_EMAIL;
}

/**
 * Seed three estimates through the real tables. The migration triggers turn
 * the timestamps into product events, which is the same path the product
 * writes at runtime.
 */
function seedOwnerFunnel(userId: string): void {
  const db = new Database(E2E_DATABASE_URL);
  const now = Date.now();
  const insertEstimate = db.prepare(
    "insert into estimate (id, user_id, title, status, sent_at, viewed_at, approved_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );

  try {
    insertEstimate.run(
      randomUUID(),
      userId,
      "Согласована",
      "approved",
      now - 3_000,
      now - 2_000,
      now - 1_000,
      now - 4_000,
      now,
    );
    insertEstimate.run(
      randomUUID(),
      userId,
      "Просмотрена",
      "viewed",
      now - 3_000,
      now - 2_000,
      null,
      now - 4_000,
      now,
    );
    insertEstimate.run(
      randomUUID(),
      userId,
      "Черновик",
      "draft",
      null,
      null,
      null,
      now - 4_000,
      now,
    );

    const approvedId = (
      db
        .prepare(
          "select id from estimate where user_id = ? and status = 'approved' limit 1",
        )
        .get(userId) as { id: string }
    ).id;

    db.prepare(
      "insert into estimate_payment (id, user_id, estimate_id, amount_minor, paid_at, method, status, refunded_minor, comment, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      randomUUID(),
      userId,
      approvedId,
      100_000,
      now,
      "cash",
      "succeeded",
      0,
      "",
      now,
    );
  } finally {
    db.close();
  }
}

test("the owner sees the funnel from real server events", async ({ page }) => {
  const email = await signUpAsOwner(page);
  const userId = userIdFor(email);

  seedOwnerFunnel(userId);

  await page.goto("/analytics?period=all");

  await expect(
    page.getByRole("heading", { name: "Аналитика воронки" }),
  ).toBeVisible();
  await expect(
    page.getByTestId("analytics-stage-estimate.created"),
  ).toBeVisible();
  await expect(
    page.getByTestId("analytics-stage-estimate.payment_received"),
  ).toBeVisible();

  expect(
    Number(
      await page.getByTestId("analytics-count-estimate.created").innerText(),
    ),
  ).toBeGreaterThanOrEqual(3);
  expect(
    Number(await page.getByTestId("analytics-count-estimate.sent").innerText()),
  ).toBeGreaterThanOrEqual(2);
  expect(
    Number(
      await page.getByTestId("analytics-count-estimate.viewed").innerText(),
    ),
  ).toBeGreaterThanOrEqual(2);
  expect(
    Number(
      await page.getByTestId("analytics-count-estimate.approved").innerText(),
    ),
  ).toBeGreaterThanOrEqual(1);
  expect(
    Number(
      await page
        .getByTestId("analytics-count-estimate.payment_received")
        .innerText(),
    ),
  ).toBeGreaterThanOrEqual(1);

  await page.setViewportSize({ width: 360, height: 800 });

  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
});

test("another signed-in account gets the same 404 as a missing page", async ({
  page,
}) => {
  await signUp(page);

  const response = await page.goto("/analytics");

  expect(response?.status()).toBe(404);
});
