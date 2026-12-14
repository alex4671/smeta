import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";

/**
 * Account and recovery flows against the production build. Emails are not
 * delivered in the test environment, so the assertions cover the browser side:
 * the account mutations, the generic recovery response and the rejection of a
 * bad token.
 */

const PASSWORD = "password123";
const NEW_PASSWORD = "newpassword123";

/**
 * Better Auth mails the token, which the test environment cannot read. Writing
 * the same verification row the request would create exercises the real reset
 * endpoint without reaching into crypto.
 */
function seedResetToken(
  email: string,
  { expired = false }: { expired?: boolean } = {},
): string {
  const db = new Database(E2E_DATABASE_URL);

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
