import { expect, test } from "@playwright/test";

import { removePasswordCredential, signIn, signOut, signUp } from "./helpers";

const NEW_PASSWORD = "newpassword123";

/**
 * A Yandex account has no password credential. These cases remove the
 * credential row from a freshly created account so the page takes the same
 * branch a real OAuth-only visitor sees.
 */

test("sets a first password and then signs in with it", async ({ page }) => {
  const email = await signUp(page);
  removePasswordCredential(email);

  await page.goto("/account");
  await expect(
    page.getByText("У этого аккаунта пока нет пароля"),
  ).toBeVisible();
  await expect(page.getByLabel(/^Текущий пароль/)).toHaveCount(0);

  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Задать пароль" }).click();

  await expect(
    page.getByText(
      "Пароль задан. Теперь можно входить по электронной почте и паролю.",
    ),
  ).toBeVisible();

  await signOut(page);
  await signIn(page, email, NEW_PASSWORD);
});

test("deletes an OAuth-only account after explicit confirmation", async ({
  page,
}) => {
  const email = await signUp(page);
  removePasswordCredential(email);

  await page.goto("/account");
  await expect(page.getByLabel("Пароль для удаления аккаунта")).toHaveCount(0);

  await page
    .getByRole("checkbox", { name: "Я понимаю, что это нельзя отменить." })
    .check();
  await page.getByRole("button", { name: "Удалить аккаунт" }).click();

  await expect(page).toHaveURL(/\/$/);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
});
