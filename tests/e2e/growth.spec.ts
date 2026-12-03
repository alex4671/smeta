import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { PASSWORD, signOut, signUp } from "./helpers";

/**
 * Growth flows: a referral link records the new account, and a promo code is
 * accepted by the checkout while an unknown one is refused. The E2E server has
 * no payment provider configured, so a valid code reaches the infrastructure
 * refusal instead of a provider page — which still proves the code passed
 * validation and that codes are never rendered publicly.
 */

function withDatabase<T>(run: (db: Database.Database) => T): T {
  const db = new Database(E2E_DATABASE_URL);

  try {
    return run(db);
  } finally {
    db.close();
  }
}

function seedPromoCode(): string {
  const now = Date.now();

  withDatabase((db) => {
    db.prepare(
      `insert into promo_code (
        id, code, kind, percent_off, amount_off_minor, max_uses,
        per_user_limit, starts_at, ends_at, active, note, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "GROWTH20",
      "percent",
      20,
      null,
      100,
      1,
      null,
      null,
      1,
      null,
      now,
      now,
    );
  });

  return "GROWTH20";
}

function referralFor(email: string): { status: string; code: string } | null {
  return withDatabase((db) => {
    const row = db
      .prepare(
        `select r.status as status, r.code as code
           from referral r
           join user u on u.id = r.referee_user_id
          where u.email = ?`,
      )
      .get(email) as { status: string; code: string } | undefined;

    return row ?? null;
  });
}

async function isolateClientAddress(page: Page): Promise<void> {
  const third = Math.floor(Math.random() * 256);
  const fourth = Math.floor(Math.random() * 256);

  await page.context().setExtraHTTPHeaders({
    "x-forwarded-for": `198.51.${third}.${fourth}`,
  });
}

async function signUpThroughLink(page: Page, link: string): Promise<string> {
  const email = `e2e-${randomUUID()}@example.com`;

  await isolateClientAddress(page);
  await page.goto(link);
  await expect(page.getByText("Вас пригласили")).toBeVisible();
  await page.getByLabel("Имя").fill("Борис");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);

  return email;
}

test("a referral link records the new account as pending", async ({ page }) => {
  const referrerEmail = await signUp(page);

  await page.goto("/invite");
  const codeText = await page.getByText(/Ваш код:/).textContent();
  const code = /Ваш код:\s*([A-Z0-9]+)/.exec(codeText ?? "")?.[1];

  expect(code).toBeTruthy();
  await expect(page.getByText(/\/signup\?ref=/)).toBeVisible();

  await signOut(page);
  const refereeEmail = await signUpThroughLink(page, "/signup?ref=" + code);

  expect(referralFor(refereeEmail)).toEqual({ status: "pending", code });

  // The referrer sees the invitation counted on their own page.
  await signOut(page);
  await page.goto("/login");
  await page.getByLabel("Электронная почта").fill(referrerEmail);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto("/invite");
  await expect(page.getByText("Приглашено: 1")).toBeVisible();
  await expect(page.getByText("Ждут оплаты: 1")).toBeVisible();
});

test("checkout refuses an unknown promo code and accepts a valid one", async ({
  page,
}) => {
  const code = seedPromoCode();
  await signUp(page);

  await page.goto("/billing");

  // A code is never published on the page.
  await expect(page.getByText(code)).toHaveCount(0);

  const promo = page.getByLabel("Промокод");
  await promo.fill("DOESNOTEXIST");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Перейти к оплате" }).click();

  await expect(page.getByRole("alert")).toContainText("Промокод не найден.");

  await promo.fill(code);
  await page.getByRole("button", { name: "Перейти к оплате" }).click();

  // The code passed validation; the server then refuses because no payment
  // provider is configured in the E2E environment.
  await expect(page.getByRole("alert")).toContainText(
    "Оплата ещё не настроена",
  );
});
