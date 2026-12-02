import { formatRuDate } from "../../app/lib/utils/dates";
import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";

import { signUp } from "./helpers";
import { seedSubscription } from "./billing-helpers";

const DAY_MS = 24 * 60 * 60 * 1000;
const DB_PATH = process.env.DATABASE_URL ?? "./data/app.db";

/**
 * Dunning bookkeeping that the shared seed helper does not cover. The rows are
 * written directly, exactly as the renewal tick would leave them; no provider
 * call is made by this suite.
 */
function setDunning(
  email: string,
  options: {
    status: "past_due" | "rebind_required" | "suspended";
    retryCount: number;
    nextRetryAt: Date | null;
    reason: string;
  },
): void {
  const db = new Database(DB_PATH);

  try {
    db.prepare(
      `update subscription
         set status = ?, retry_count = ?, next_retry_at = ?, last_failure_reason = ?
       where user_id = (select id from user where email = ?)`,
    ).run(
      options.status,
      options.retryCount,
      options.nextRetryAt?.getTime() ?? null,
      options.reason,
      email,
    );
  } finally {
    db.close();
  }
}

function day(value: Date): string {
  return formatRuDate(value);
}

test("shows the decline, attempt count and next attempt for a past-due subscription", async ({
  page,
}) => {
  const email = await signUp(page);
  const periodEnd = new Date(Date.now() - DAY_MS);
  const nextRetryAt = new Date(Date.now() + DAY_MS);
  const accessEnds = new Date(periodEnd.getTime() + 7 * DAY_MS);

  seedSubscription(email, {
    status: "past_due",
    currentPeriodEnd: periodEnd,
  });
  setDunning(email, {
    status: "past_due",
    retryCount: 1,
    nextRetryAt,
    reason: "insufficient_funds",
  });

  await page.goto("/billing");

  await expect(page.getByText("Платёж не прошёл")).toBeVisible();
  await expect(page.getByText(/недостатка средств/i)).toBeVisible();
  await expect(page.getByText(/Неудачная попытка 1 из 4/)).toBeVisible();
  await expect(
    page.getByText("Следующая попытка: " + day(nextRetryAt) + "."),
  ).toBeVisible();
  await expect(
    page.getByText("Доступ действует до " + day(accessEnds) + "."),
  ).toBeVisible();

  // Dunning keeps access, but the subscriber still needs every way out: the
  // cancellation controls and a checkout that adds a working card.
  await expect(page.getByText("Активна", { exact: true })).toBeVisible();

  for (const name of [
    "Отменить в конце периода",
    "Отменить сейчас с возвратом",
    "Удалить способ оплаты",
  ]) {
    await expect(page.getByRole("button", { name })).toBeVisible();
  }

  await expect(
    page.getByRole("heading", { name: "Добавить новый способ оплаты" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Добавить новый способ оплаты" }),
  ).toHaveAttribute("href", "#start-subscription");
  await expect(
    page.getByRole("button", { name: "Перейти к оплате" }),
  ).toBeVisible();

  // The account page offers the same fix-card route.
  await page.goto("/account");
  await expect(
    page.getByRole("link", { name: "Добавить новый способ оплаты" }),
  ).toHaveAttribute("href", "/billing#start-subscription");
  await expect(
    page.getByRole("button", { name: "Удалить способ оплаты" }),
  ).toBeVisible();
});

test("asks for a new card after a permanent decline", async ({ page }) => {
  const email = await signUp(page);

  seedSubscription(email, {
    status: "rebind_required",
    paymentMethodId: null,
    cardLast4: null,
    cardBrand: null,
    cardExpiryMonth: null,
    cardExpiryYear: null,
  });
  setDunning(email, {
    status: "rebind_required",
    retryCount: 1,
    nextRetryAt: null,
    reason: "card_expired",
  });

  await page.goto("/billing");

  await expect(
    page.getByText("Добавить новый способ оплаты").first(),
  ).toBeVisible();
  await expect(
    page.getByText(/Срок действия сохранённой карты истёк/),
  ).toBeVisible();
  await expect(
    page.getByText(/Сохранённый способ оплаты отсутствует/i),
  ).toBeVisible();

  // The add-card path is the ordinary checkout form on this page, so a plain
  // form POST with the untouched consent box still refuses.
  const addCard = page.getByRole("link", {
    name: "Добавить новый способ оплаты",
  });

  await expect(addCard).toHaveAttribute("href", "#start-subscription");
  await expect(
    page.getByRole("button", { name: "Перейти к оплате" }),
  ).toBeVisible();

  // A new card means a new consent: the checkbox starts empty.
  await expect(page.getByRole("checkbox")).not.toBeChecked();
});

test("shows that access has ended after a suspension", async ({ page }) => {
  const email = await signUp(page);

  seedSubscription(email, {
    status: "suspended",
    currentPeriodEnd: new Date(Date.now() - 10 * DAY_MS),
  });
  setDunning(email, {
    status: "suspended",
    retryCount: 4,
    nextRetryAt: null,
    reason: "insufficient_funds",
  });

  await page.goto("/billing");

  await expect(page.getByText("Подписка приостановлена")).toBeVisible();
  await expect(page.getByText(/недостатка средств/i)).toBeVisible();
  await expect(page.getByText(/Доступ закончился/)).toBeVisible();
  await expect(page.getByText(/Следующая попытка/)).toHaveCount(0);
});
