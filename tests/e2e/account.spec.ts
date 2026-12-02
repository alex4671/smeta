import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

/**
 * Account and recovery flows against the production build. Emails are not
 * delivered in the test environment, so the assertions cover the browser side:
 * the account mutations, the generic recovery response and the rejection of a
 * bad token.
 */

const PASSWORD = "password123";
const NEW_PASSWORD = "newpassword123";
const DB_PATH = process.env.DATABASE_URL ?? "./data/app.db";

/**
 * Better Auth mails the token, which the test environment cannot read. Writing
 * the same verification row the request would create exercises the real reset
 * endpoint without reaching into crypto.
 */
function seedResetToken(
  email: string,
  { expired = false }: { expired?: boolean } = {},
): string {
  const db = new Database(DB_PATH);

  try {
    const user = db
      .prepare("select id from user where email = ?")
      .get(email) as { id: string } | undefined;

    if (!user) throw new Error("Нет пользователя для " + email);

    const token = randomUUID().replaceAll("-", "");
    const now = Date.now();

    db.prepare(
      "insert into verification (id, identifier, value, expires_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?)",
    ).run(
      randomUUID(),
      "reset-password:" + token,
      user.id,
      expired ? now - 60_000 : now + 30 * 60_000,
      now,
      now,
    );

    return token;
  } finally {
    db.close();
  }
}

async function signOut(page: Page): Promise<void> {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function signUp(page: Page): Promise<string> {
  const email = `e2e-${crypto.randomUUID()}@example.com`;

  await page.goto("/signup");
  await page.getByLabel("Имя").fill("Ada Lovelace");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);

  return email;
}

test("updates the profile and password, then signs in with the new one", async ({
  page,
}) => {
  const email = await signUp(page);

  await page.getByRole("link", { name: "Настройки аккаунта" }).click();
  await expect(page).toHaveURL(/\/account$/);

  await page.getByLabel("Имя").fill("Ada B. Lovelace");
  await page.getByRole("button", { name: "Сохранить имя" }).click();
  await expect(page.getByText("Профиль обновлён.")).toBeVisible();
  await expect(page.getByLabel("Имя")).toHaveValue("Ada B. Lovelace");

  await page.getByLabel(/^Текущий пароль/).fill(PASSWORD);
  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Обновить пароль" }).click();
  await expect(page.getByText("Пароль обновлён.")).toBeVisible();

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto("/login");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText(email)).toBeVisible();
});

test("deletes the account and cannot sign in afterwards", async ({ page }) => {
  const email = await signUp(page);

  await page.getByRole("link", { name: "Настройки аккаунта" }).click();
  await page.getByLabel("Пароль для удаления аккаунта").fill(PASSWORD);
  await page.getByRole("button", { name: "Удалить аккаунт" }).click();

  await expect(page).toHaveURL(/\/$/);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page.getByRole("alert")).toBeVisible();
});

test("answers a reset request without revealing account existence", async ({
  page,
}) => {
  await page.goto("/forgot-password");
  await page
    .getByLabel("Электронная почта")
    .fill(`e2e-${crypto.randomUUID()}@example.com`);
  await page.getByRole("button", { name: "Отправить ссылку" }).click();

  await expect(
    page.getByText("Если аккаунт с таким адресом существует"),
  ).toBeVisible();
});

test("resets the password with a valid token and rejects reuse", async ({
  page,
}) => {
  const email = await signUp(page);
  const token = seedResetToken(email);
  await signOut(page);

  await page.goto("/reset-password?token=" + token);
  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сохранить новый пароль" }).click();

  await expect(page).toHaveURL(/\/login\?reset=1$/);
  await expect(page.getByText("Пароль обновлён")).toBeVisible();

  // The token is single-use: the same link must fail the second time.
  await page.goto("/reset-password?token=" + token);
  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сохранить новый пароль" }).click();

  await expect(
    page.getByText("Ссылка для сброса недействительна или истекла."),
  ).toBeVisible();

  await page.goto("/login");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
});

test("resets the password from a link opened while signed in", async ({
  page,
}) => {
  const email = await signUp(page);

  // The account page is not the only way to forget a password: a signed-in
  // visitor following the link from their inbox must not be bounced to the
  // dashboard with the token dropped.
  const token = seedResetToken(email);
  await page.goto("/reset-password?token=" + token);

  await expect(
    page.getByRole("heading", { name: "Выберите новый пароль" }),
  ).toBeVisible();

  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сохранить новый пароль" }).click();

  await expect(page).toHaveURL(/\/login\?reset=1$/);
  await expect(page.getByText("Пароль обновлён")).toBeVisible();
});

test("rejects an expired reset token", async ({ page }) => {
  const email = await signUp(page);
  const token = seedResetToken(email, { expired: true });
  await signOut(page);

  await page.goto("/reset-password?token=" + token);
  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сохранить новый пароль" }).click();

  await expect(
    page.getByText("Ссылка для сброса недействительна или истекла."),
  ).toBeVisible();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("renders the new name after a plain profile POST", async ({ page }) => {
    await signUp(page);

    await page.goto("/account");
    await page.getByLabel("Имя").fill("Ada B. Lovelace");
    await page.getByRole("button", { name: "Сохранить имя" }).click();

    await expect(page.getByText("Профиль обновлён.")).toBeVisible();
    // The document response re-runs the loaders in the same request as the
    // action, so a cached pre-action session would paint the old name.
    await expect(page.getByLabel("Имя")).toHaveValue("Ada B. Lovelace");
  });

  test("resets a password through a plain form POST", async ({ page }) => {
    const email = await signUp(page);
    const token = seedResetToken(email);
    await signOut(page);

    await page.goto("/reset-password?token=" + token);
    await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
    await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Сохранить новый пароль" }).click();

    await expect(page).toHaveURL(/\/login\?reset=1$/);
    await expect(page.getByText("Пароль обновлён")).toBeVisible();
  });
});

test("rejects reset and verification links with a bad token", async ({
  page,
}) => {
  await page.goto("/reset-password?token=not-a-real-token");
  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сохранить новый пароль" }).click();

  await expect(
    page.getByText("Ссылка для сброса недействительна или истекла."),
  ).toBeVisible();

  await page.goto("/verify-email?token=not-a-real-token");
  await expect(
    page.getByRole("heading", { name: "Не удалось подтвердить почту" }),
  ).toBeVisible();
});
