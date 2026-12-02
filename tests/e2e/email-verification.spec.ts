import { expect, test } from "@playwright/test";

import { signVerificationToken } from "../helpers/verification-token";
import { signIn, signOut, signUp, userIdFor } from "./helpers";

/**
 * Verification links are normally mailed. The test environment cannot read an
 * inbox, so these cases mint the same signed token the mail would carry and
 * follow it through the real /verify-email route.
 */

test("confirms a sign-up address and signs the visitor in", async ({
  page,
}) => {
  const email = await signUp(page);

  await expect(page.getByText("Почта не подтверждена")).toBeVisible();

  await signOut(page);

  const token = signVerificationToken({ email, userId: userIdFor(email) });
  await page.goto("/verify-email?token=" + token);

  await expect(
    page.getByRole("heading", { name: "Почта подтверждена" }),
  ).toBeVisible();
  await expect(page.getByText("вы вошли в аккаунт")).toBeVisible();

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText("Почта не подтверждена")).toHaveCount(0);

  await page.goto("/account");
  await expect(page.getByText("Подтверждена")).toBeVisible();
});

test("resends a confirmation from the account page", async ({ page }) => {
  await signUp(page);

  await page.goto("/account");
  await page.getByRole("button", { name: "Отправить письмо повторно" }).click();

  await expect(
    page.getByText("Письмо для подтверждения отправлено."),
  ).toBeVisible();
});

test("confirms a new address and signs in with it", async ({ page }) => {
  const email = await signUp(page);
  const newEmail = `e2e-${crypto.randomUUID()}@example.com`;

  await page.goto("/account");
  await page.getByLabel(/^Новая электронная почта/).fill(newEmail);
  await page.getByRole("button", { name: "Изменить почту" }).click();
  await expect(
    page.getByText("Подтвердите смену адреса по ссылке в письме"),
  ).toBeVisible();

  const token = signVerificationToken({
    email,
    updateTo: newEmail,
    requestType: "change-email-verification",
    userId: userIdFor(email),
  });
  await page.goto("/verify-email?token=" + token);

  await expect(
    page.getByRole("heading", { name: "Адрес почты обновлён" }),
  ).toBeVisible();
  await expect(
    page.getByText(`Теперь вы входите с адресом ${newEmail}`),
  ).toBeVisible();

  await page.getByRole("link", { name: "Перейти в аккаунт" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByText(newEmail)).toBeVisible();

  await signOut(page);
  await signIn(page, newEmail);
  await expect(page.getByText(newEmail)).toBeVisible();
});

test("changes a verified account's address through both links", async ({
  page,
}) => {
  const email = await signUp(page);
  const userId = userIdFor(email);

  // Confirm the original address first: a verified account takes the
  // two-step change flow, not the single link an unverified account gets.
  await page.goto(
    "/verify-email?token=" + signVerificationToken({ email, userId }),
  );
  await expect(
    page.getByRole("heading", { name: "Почта подтверждена" }),
  ).toBeVisible();

  const newEmail = `e2e-${crypto.randomUUID()}@example.com`;
  await page.goto("/account");
  await page.getByLabel(/^Новая электронная почта/).fill(newEmail);
  await page.getByRole("button", { name: "Изменить почту" }).click();
  await expect(
    page.getByText("Подтвердите смену адреса по ссылке в письме"),
  ).toBeVisible();

  // Step one is the confirmation sent to the address on the account.
  await page.goto(
    "/verify-email?token=" +
      signVerificationToken({
        email,
        updateTo: newEmail,
        requestType: "change-email-confirmation",
        userId,
      }),
  );
  await expect(
    page.getByRole("heading", { name: "Почта подтверждена" }),
  ).toBeVisible();

  // Step two is the link sent to the new address.
  await page.goto(
    "/verify-email?token=" +
      signVerificationToken({
        email,
        updateTo: newEmail,
        requestType: "change-email-verification",
        userId,
      }),
  );
  await expect(
    page.getByRole("heading", { name: "Адрес почты обновлён" }),
  ).toBeVisible();

  await page.goto("/account");
  await expect(page.getByText(newEmail)).toBeVisible();
  await expect(page.getByText("Подтверждена")).toBeVisible();
});
