import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";

/** Shared credential and database helpers for the auth e2e suites. */
export const PASSWORD = "password123";

/**
 * The sign-up limiter is deliberately 50 per hour per client address. The
 * parallel e2e suite creates more accounts than that from one address, which
 * would make unrelated tests fail with 429. Give each credential flow its own
 * address; the limiter itself is covered by unit tests.
 */
async function isolateClientAddress(page: Page): Promise<void> {
  const third = Math.floor(Math.random() * 256);
  const fourth = Math.floor(Math.random() * 256);

  await page.context().setExtraHTTPHeaders({
    "x-forwarded-for": `198.51.${third}.${fourth}`,
  });
}

export async function signUp(page: Page): Promise<string> {
  const email = `e2e-${randomUUID()}@example.com`;

  await isolateClientAddress(page);
  await page.goto("/signup");
  await page.getByLabel("Имя").fill("Ada Lovelace");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  // The shell paints before React Router attaches its click handlers. A test
  // that clicks the header immediately can otherwise preventDefault without a
  // navigation, which looks like a missing link. Wait for the page to settle.
  await page.waitForLoadState("networkidle");

  return email;
}

export async function signIn(
  page: Page,
  email: string,
  password = PASSWORD,
): Promise<void> {
  await isolateClientAddress(page);
  await page.goto("/login");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(password);
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await page.waitForLoadState("networkidle");
}

/**
 * An inline field (Mantine Editable) is plain text until clicked, so a test
 * clicks the text first, types into the field and confirms with Enter — the
 * same three steps a person takes.
 */
export async function fillInlineField(
  page: Page,
  label: string,
  value: string,
  options: { index?: number; last?: boolean } = {},
): Promise<void> {
  const previews = page.getByRole("button", { name: label, exact: true });
  const preview = options.last
    ? previews.last()
    : previews.nth(options.index ?? 0);

  await preview.click();

  // The preview is a div with role button, so the editing control is the only
  // text field with this label. A datalist makes the input a combobox; an
  // unedited row keeps its preview's aria-label, which is not a text field.
  const input = page
    .getByRole("textbox", { name: label, exact: true })
    .or(page.getByRole("combobox", { name: label, exact: true }));

  await input.fill(value);
  await input.press("Enter");
}

/** The rail is the page's only navigation: a tab is a button. */
export async function openTab(page: Page, name: string): Promise<void> {
  // A click before hydration is a no-op: the tab is client state, not a link.
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name, exact: true }).click();
}

/** The text an inline field shows while it is not being edited. */
export function inlineField(
  page: Page,
  label: string,
  options: { index?: number; last?: boolean } = {},
) {
  const previews = page.getByRole("button", { name: label, exact: true });

  return options.last ? previews.last() : previews.nth(options.index ?? 0);
}

export async function signOut(page: Page): Promise<void> {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/$/);
}

function withDatabase<T>(run: (db: Database.Database) => T): T {
  const db = new Database(E2E_DATABASE_URL);

  try {
    return run(db);
  } finally {
    db.close();
  }
}

export function userIdFor(email: string): string {
  return withDatabase((db) => {
    const row = db.prepare("select id from user where email = ?").get(email) as
      | { id: string }
      | undefined;

    if (!row) throw new Error("Нет пользователя для " + email);

    return row.id;
  });
}

/**
 * Better Auth mails the reset token, which the test environment cannot read.
 * Writing the same verification row the request would create exercises the
 * real reset endpoint without reaching into crypto.
 */
export function seedResetToken(
  email: string,
  { expired = false }: { expired?: boolean } = {},
): string {
  return withDatabase((db) => {
    const row = db.prepare("select id from user where email = ?").get(email) as
      | { id: string }
      | undefined;

    if (!row) throw new Error("Нет пользователя для " + email);

    const token = randomUUID().replaceAll("-", "");
    const now = Date.now();

    db.prepare(
      "insert into verification (id, identifier, value, expires_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?)",
    ).run(
      randomUUID(),
      "reset-password:" + token,
      row.id,
      expired ? now - 60_000 : now + 30 * 60_000,
      now,
      now,
    );

    return token;
  });
}

/**
 * Turn a password account into the shape an OAuth-only account has: a user and
 * a session, but no credential row. The account page should then offer "Set
 * password" and password-free deletion, exactly as it does for Yandex users.
 */
export function removePasswordCredential(email: string): void {
  withDatabase((db) => {
    db.prepare(
      "delete from account where provider_id = 'credential' and user_id = (select id from user where email = ?)",
    ).run(email);
  });
}
