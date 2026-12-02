import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { signVerificationToken } from "../helpers/verification-token";
import { signIn, signOut, signUp, userIdFor } from "./helpers";

/**
 * Regression coverage for the verification-page copy, the change-of-address
 * verification state and the logout origin check.
 */

test("a repeated verification link asks the visitor to sign in", async ({
  page,
}) => {
  const email = await signUp(page);
  await signOut(page);

  const token = signVerificationToken({ email, userId: userIdFor(email) });

  // First redemption creates the session.
  await page.goto("/verify-email?token=" + token);
  await expect(
    page.getByRole("heading", { name: "Почта подтверждена" }),
  ).toBeVisible();
  await expect(page.getByText("вы вошли в аккаунт")).toBeVisible();

  await signOut(page);

  // The same link still confirms the address, but it cannot sign the visitor
  // in a second time; the page must not claim that it did.
  await page.goto("/verify-email?token=" + token);
  await expect(
    page.getByRole("heading", { name: "Почта подтверждена" }),
  ).toBeVisible();
  await expect(page.getByText("Войдите, чтобы продолжить")).toBeVisible();
  await expect(page.getByText("вы вошли в аккаунт")).toHaveCount(0);

  await page.getByRole("link", { name: "Вернуться ко входу" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
});

test("confirming a changed address verifies an unverified account", async ({
  page,
}) => {
  const email = await signUp(page);
  const newEmail = `e2e-${randomUUID()}@example.com`;
  const userId = userIdFor(email);

  await page.goto("/account");
  await page.getByLabel(/^Новая электронная почта/).fill(newEmail);
  await page.getByRole("button", { name: "Изменить почту" }).click();
  await expect(
    page.getByText("Подтвердите смену адреса по ссылке в письме"),
  ).toBeVisible();

  await signOut(page);

  const token = signVerificationToken({
    email,
    updateTo: newEmail,
    requestType: "change-email-verification",
    userId,
  });
  await page.goto("/verify-email?token=" + token);
  await expect(
    page.getByRole("heading", { name: "Адрес почты обновлён" }),
  ).toBeVisible();
  await expect(
    page.getByText(`Теперь вы входите с адресом ${newEmail}`),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Вернуться ко входу" }),
  ).toBeVisible();

  await signIn(page, newEmail);
  await expect(page.getByText("Почта не подтверждена")).toHaveCount(0);

  await page.goto("/account");
  await expect(page.getByText("Подтверждена", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Отправить письмо повторно" }),
  ).toHaveCount(0);
});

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
