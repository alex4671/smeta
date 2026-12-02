import { formatRuDate } from "../../app/lib/utils/dates";
import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { PASSWORD, signUp } from "./helpers";
import { seedSubscription } from "./billing-helpers";

const DAY_MS = 24 * 60 * 60 * 1000;
const DB_PATH = process.env.DATABASE_URL ?? "./data/app.db";

/** Move a seeded subscription's period into the past, as the clock would. */
function endSubscription(email: string, end: Date, canceled: boolean): void {
  const db = new Database(DB_PATH);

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

test("cancels at the period end and shows when access ends", async ({
  page,
}) => {
  const email = await signUp(page);
  const end = new Date(Date.now() + 20 * DAY_MS);
  seedSubscription(email, { currentPeriodEnd: end });

  await page.goto("/billing");
  await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toBeVisible();

  await page.getByRole("button", { name: "Отменить в конце периода" }).click();

  await expect(page.getByText(/не продлится/i).first()).toBeVisible();
  await expect(
    page.getByText(new RegExp("Доступ действует до " + formatRuDate(end))),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Отменить в конце периода" }),
  ).toHaveCount(0);
  await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toBeVisible();
});

test("removes the saved card from the billing page", async ({ page }) => {
  const email = await signUp(page);
  seedSubscription(email);

  await page.goto("/billing");
  await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toBeVisible();

  await page.getByRole("button", { name: "Удалить способ оплаты" }).click();

  await expect(page.getByText(/Будущих списаний не будет/i)).toBeVisible();
  await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toHaveCount(0);
  await expect(
    page.getByText(/Сохранённый способ оплаты отсутствует/i),
  ).toBeVisible();
});

test("resumes a subscription cancelled at the period end", async ({ page }) => {
  const email = await signUp(page);
  const end = new Date(Date.now() + 20 * DAY_MS);
  seedSubscription(email, { currentPeriodEnd: end });

  await page.goto("/billing");
  await page.getByRole("button", { name: "Отменить в конце периода" }).click();
  await expect(page.getByText(/не продлится/i).first()).toBeVisible();

  await page.getByRole("button", { name: "Возобновить подписку" }).click();

  await expect(page.getByText(/Подписка возобновлена/)).toBeVisible();
  await expect(
    page.getByText("Следующее списание: " + formatRuDate(end)),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Отменить в конце периода" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Возобновить подписку" }),
  ).toHaveCount(0);
});

test("shows a saved wallet as a payment method, not a missing card", async ({
  page,
}) => {
  const email = await signUp(page);
  seedSubscription(email, {
    paymentMethodId: "method-wallet",
    cardLast4: null,
    cardBrand: null,
    cardExpiryMonth: null,
    cardExpiryYear: null,
  });

  await page.goto("/billing");

  await expect(
    page.getByText(/Сохранённый способ оплаты будет списан автоматически/i),
  ).toBeVisible();
  await expect(
    page.getByText(/Сохранённый способ оплаты отсутствует/i),
  ).toHaveCount(0);
  await expect(page.getByText(/Карта, оканчивающаяся на/i)).toHaveCount(0);

  // The account page renders the same summary; it must not call a saved
  // wallet a missing card either.
  await page.goto("/account");
  await expect(
    page.getByText(/Сохранённый способ оплаты будет списан автоматически/i),
  ).toBeVisible();
  await expect(
    page.getByText(/Сохранённый способ оплаты отсутствует/i),
  ).toHaveCount(0);

  await page.goto("/billing");
  await page.getByRole("button", { name: "Удалить способ оплаты" }).click();

  await expect(page.getByText(/Способ оплаты удалён/i)).toBeVisible();
  await expect(
    page.getByText(/Сохранённый способ оплаты отсутствует/i),
  ).toBeVisible();
});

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
