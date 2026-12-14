import { formatRuDate } from "../../app/lib/utils/dates";
import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { PASSWORD, signUp } from "./helpers";
import { seedSubscription } from "./billing-helpers";
import { E2E_DATABASE_URL } from "./env";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Move a seeded subscription's period into the past, as the clock would. */
function endSubscription(email: string, end: Date, canceled: boolean): void {
  const db = new Database(E2E_DATABASE_URL);

  try {
    db.prepare(
      `update subscription
         set current_period_end = ?, cancel_at_period_end = ?, canceled_at = ?
       where user_id = (select id from user where email = ?)`,
    ).run(end.getTime(), canceled ? 1 : 0, end.getTime(), email);
  } finally {
    db.close();
  }
}

function deleteAccount(page: Page) {
  return page
    .getByLabel("Пароль для удаления аккаунта")
    .fill(PASSWORD)
    .then(() => page.getByRole("button", { name: "Удалить аккаунт" }).click());
}

test("refuses account deletion while Pro is paid, then allows it after the period", async ({
  page,
}) => {
  const email = await signUp(page);
  seedSubscription(email);

  await page.goto("/account");
  await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toBeVisible();

  await deleteAccount(page);

  await expect(page.getByText(/Доступ Про действует до/i)).toBeVisible();
  await expect(page).toHaveURL(/\/account$/);

  // Cancellation completes when the paid period runs out. Move the clock's
  // input into the past and let the account loader settle the row.
  endSubscription(email, new Date(Date.now() - DAY_MS), true);
  await page.goto("/account");
  await expect(page.getByText(/Доступ действует до/i)).toBeVisible();

  await deleteAccount(page);

  await expect(page).toHaveURL(/\/$/);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("removes the card through a plain form POST", async ({ page }) => {
    const email = await signUp(page);
    seedSubscription(email);

    await page.goto("/billing");
    await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toBeVisible();

    await page.getByRole("button", { name: "Удалить способ оплаты" }).click();

    await expect(page.getByText(/Будущих списаний не будет/i)).toBeVisible();
    await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toHaveCount(
      0,
    );
  });

  test("cancels at the period end through a plain form POST", async ({
    page,
  }) => {
    const email = await signUp(page);
    const end = new Date(Date.now() + 20 * DAY_MS);
    seedSubscription(email, { currentPeriodEnd: end });

    await page.goto("/billing");
    await page
      .getByRole("button", { name: "Отменить в конце периода" })
      .click();

    await expect(page.getByText(/не продлится/i).first()).toBeVisible();
    await expect(
      page.getByText(new RegExp("Доступ действует до " + formatRuDate(end))),
    ).toBeVisible();
  });
});
