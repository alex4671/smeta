import { expect, test, type Page } from "@playwright/test";

import { PASSWORD, signUp } from "./helpers";
import {
  formatPlanPrice,
  proMonthly,
  seedPayment,
  seedSubscription,
} from "./billing-helpers";

/**
 * Immediate cancellation with a pro-rata refund, driven only through the
 * rendered page. No provider credentials exist in the test environment, so the
 * refund fails its provider call on purpose: the page must still cancel the
 * subscription and show the refund as pending instead of crashing.
 */

function cancelNow(page: Page) {
  return page
    .getByRole("button", { name: "Отменить сейчас с возвратом" })
    .click();
}

function deleteAccount(page: Page) {
  return page
    .getByLabel("Пароль для удаления аккаунта")
    .fill(PASSWORD)
    .then(() => page.getByRole("button", { name: "Удалить аккаунт" }).click());
}

test("cancels now, ends access and shows the pending refund", async ({
  page,
}) => {
  const email = await signUp(page);
  const seeded = seedSubscription(email);
  seedPayment(seeded.userId, seeded.subscriptionId, { status: "succeeded" });

  await page.goto("/billing");
  await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toBeVisible();

  await cancelNow(page);

  await expect(page.getByText(/Подписка отменена/)).toBeVisible();
  await expect(page.getByText(/Доступ закончился/)).toBeVisible();
  await expect(
    page.getByText(/в ожидании и будет повторён автоматически/),
  ).toBeVisible();

  // The refund row is its own history entry, and the card is gone so nothing
  // can be charged again.
  await expect(page.getByRole("heading", { name: "Возвраты" })).toBeVisible();
  await expect(page.getByText(/₽ · в ожидании/)).toBeVisible();
  await expect(
    page.getByText(/Сохранённый способ оплаты отсутствует/i),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Отменить в конце периода" }),
  ).toHaveCount(0);

  // Access really ended: the gated page refuses on the server.
  await page.goto("/pro");
  await expect(page.getByText(/Требуется платный тариф/)).toBeVisible();
});

test("refunds the whole charge when cancelling immediately after buying", async ({
  page,
}) => {
  const email = await signUp(page);
  const seeded = seedSubscription(email, {
    currentPeriodStart: new Date(Date.now() - 60_000),
    currentPeriodEnd: new Date(Date.now() + 29 * 24 * 60 * 60 * 1000),
  });
  seedPayment(seeded.userId, seeded.subscriptionId, { status: "succeeded" });

  await page.goto("/billing");
  await cancelNow(page);

  // One minute in, the pro-rata figure would leave a few kopeck behind, which
  // YooKassa rejects. The only accepted refund is the full charge.
  const price = formatPlanPrice(proMonthly);

  await expect(page.getByText(`Возврат ${price} в ожидании`)).toBeVisible();
  await expect(page.getByText(`${price} · в ожидании`)).toBeVisible();
});

test("lets the account be deleted right after an immediate cancellation", async ({
  page,
}) => {
  const email = await signUp(page);
  const seeded = seedSubscription(email);
  seedPayment(seeded.userId, seeded.subscriptionId, { status: "succeeded" });

  await page.goto("/billing");
  await cancelNow(page);
  await expect(page.getByText(/Подписка отменена/)).toBeVisible();

  await page.goto("/account");
  await expect(page.getByText(/Возврат .* в ожидании/)).toBeVisible();

  await deleteAccount(page);

  await expect(page).toHaveURL(/\/$/);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("cancels now with a refund through a plain form POST", async ({
    page,
  }) => {
    const email = await signUp(page);
    const seeded = seedSubscription(email);
    seedPayment(seeded.userId, seeded.subscriptionId, { status: "succeeded" });

    await page.goto("/billing");
    await expect(page.getByText(/Карта, оканчивающаяся на 4242/)).toBeVisible();

    await cancelNow(page);

    await expect(page.getByText(/Подписка отменена/)).toBeVisible();
    await expect(page.getByText(/Доступ закончился/)).toBeVisible();
    await expect(page.getByText(/₽ · в ожидании/)).toBeVisible();
    await expect(
      page.getByText(/Сохранённый способ оплаты отсутствует/i),
    ).toBeVisible();
  });
});
