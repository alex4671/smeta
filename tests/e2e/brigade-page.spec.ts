import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { signUp, userIdFor } from "./helpers";

// A real 1x1 PNG: the server detects the type from the bytes, and the browser
// paints the image, so a broken element cannot stand in for a served photo.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
  "base64",
);

function withDatabase<T>(run: (db: Database.Database) => T): T {
  const db = new Database(E2E_DATABASE_URL);

  try {
    return run(db);
  } finally {
    db.close();
  }
}

function seedTeamPlan(userId: string): void {
  withDatabase((db) => {
    const now = Date.now();

    db.prepare(
      "insert into subscription (id, user_id, plan_id, status, amount_minor, currency, interval, interval_months, current_period_start, current_period_end, is_test, cancel_at_period_end) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)",
    ).run(
      randomUUID(),
      userId,
      "team-monthly",
      "active",
      299_000,
      "RUB",
      "month",
      1,
      now - 10 * 24 * 60 * 60 * 1000,
      now + 20 * 24 * 60 * 60 * 1000,
    );

    db.prepare(
      "insert into contractor_profile (id, user_id, display_name, phone, email, address) values (?, ?, ?, ?, ?, ?)",
    ).run(
      randomUUID(),
      userId,
      "Бригада Ивана",
      "+7 900 111-22-33",
      "ivan@example.com",
      "Москва, ул. Ленина, 1",
    );

    db.prepare(
      "insert into price_item (id, user_id, kind, name, normalized_name, unit, price_minor) values (?, ?, 'work', ?, ?, ?, ?)",
    ).run(
      randomUUID(),
      userId,
      "Поклейка обоев",
      "поклейка обоев",
      "м²",
      50_000,
    );
  });
}

function seedObject(userId: string): string {
  const objectId = randomUUID();

  withDatabase((db) => {
    db.prepare(
      "insert into object (id, user_id, name, address) values (?, ?, ?, ?)",
    ).run(objectId, userId, "Квартира на Ленина", "ул. Ленина, 1");
  });

  return objectId;
}

function seedCompletedEstimate(userId: string, objectId: string): string {
  const estimateId = randomUUID();

  withDatabase((db) => {
    db.prepare(
      "insert into estimate (id, user_id, title, status, object_id) values (?, ?, ?, 'completed', ?)",
    ).run(estimateId, userId, "Ремонт кухни", objectId);
  });

  return estimateId;
}

function seedVisiblePhoto(userId: string, estimateId: string): void {
  const storageKey = randomUUID() + ".png";
  const uploadDir = join(process.cwd(), "data", "uploads");

  mkdirSync(uploadDir, { recursive: true });
  writeFileSync(join(uploadDir, storageKey), PNG);

  withDatabase((db) => {
    db.prepare(
      "insert into estimate_attachment (id, user_id, estimate_id, kind, storage_key, mime_type, size_bytes, client_visible) values (?, ?, ?, 'after', ?, 'image/png', ?, 1)",
    ).run(randomUUID(), userId, estimateId, storageKey, PNG.byteLength);
  });
}

function horizontalOverflow(page: import("@playwright/test").Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

test("enables the page, adds a portfolio object and receives a lead", async ({
  page,
  browser,
}) => {
  const email = await signUp(page);
  const userId = userIdFor(email);
  const slug = "e2e-" + userId.replaceAll("-", "").slice(0, 8).toLowerCase();
  const objectId = seedObject(userId);
  const estimateId = seedCompletedEstimate(userId, objectId);

  seedTeamPlan(userId);
  seedVisiblePhoto(userId, estimateId);

  await page.goto("/brigade");

  await expect(
    page.getByRole("heading", { name: "Страница бригады", level: 1 }),
  ).toBeVisible();

  // One switch and a stable address turn the page on.
  await page.getByLabel("Адрес страницы", { exact: true }).fill(slug);
  await page
    .getByLabel("Описание", { exact: true })
    .fill("Ремонт квартир под ключ: кухни, санузлы и отделка.");
  await page.getByLabel("Страница включена", { exact: true }).check();
  await page.getByRole("button", { name: "Сохранить настройки" }).click();

  await expect(page.getByText("Страница включена.")).toBeVisible();

  // A completed object with a visible photo is chosen for the portfolio.
  await page.getByRole("checkbox", { name: /Квартира на Ленина/ }).check();
  await page.getByRole("button", { name: "Сохранить портфолио" }).click();
  await expect(page.getByText("Портфолио сохранено.")).toBeVisible();

  await page.getByLabel("Автор", { exact: true }).first().fill("Анна");
  await page
    .getByLabel("Текст отзыва", { exact: true })
    .first()
    .fill("Сделали быстро и аккуратно.");
  await page.getByRole("button", { name: "Добавить отзыв" }).click();
  await expect(page.getByText("Отзыв добавлен.")).toBeVisible();

  // A visitor without the owner session reads the page at phone width.
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  await guestPage.setViewportSize({ width: 360, height: 800 });

  const opened = await guestPage.goto("/b/" + slug);

  expect(opened?.status()).toBe(200);
  await expect(
    guestPage.getByRole("heading", { name: "Бригада Ивана", level: 1 }),
  ).toBeVisible();
  await expect(guestPage.getByText("Ремонт квартир под ключ")).toBeVisible();
  await expect(guestPage.getByTestId("brigade-price")).toHaveCount(1);
  await expect(guestPage.getByTestId("brigade-photo")).toHaveCount(1);
  await expect(guestPage.getByTestId("brigade-public-review")).toHaveCount(1);
  await expect(guestPage.getByText("+7 900 111-22-33")).toBeVisible();
  expect(await horizontalOverflow(guestPage)).toBeLessThanOrEqual(1);

  // The lead form writes a record the owner finds in the inbox.
  await guestPage.getByLabel("Имя", { exact: true }).fill("Мария");
  await guestPage
    .getByLabel("Телефон", { exact: true })
    .fill("+7 900 222-33-44");
  await guestPage
    .getByLabel("Сообщение", { exact: true })
    .fill("Нужен ремонт кухни в марте.");
  await guestPage.getByRole("button", { name: "Отправить заявку" }).click();
  await expect(guestPage.getByTestId("brigade-lead-success")).toContainText(
    "Заявка отправлена",
  );

  await page.goto("/brigade");
  await expect(page.getByTestId("brigade-lead")).toHaveCount(1);
  await expect(page.getByTestId("brigade-lead")).toContainText("Мария");
  await expect(page.getByTestId("brigade-lead")).toContainText(
    "+7 900 222-33-44",
  );
  await expect(page.getByTestId("brigade-lead")).toContainText(
    "Нужен ремонт кухни в марте.",
  );

  // Turning the switch off closes the public address immediately.
  await page.getByLabel("Страница включена", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await expect(page.getByText(/Страница выключена/)).toBeVisible();

  const closed = await guestPage.goto("/b/" + slug);

  expect(closed?.status()).toBe(404);

  // The owner can still preview the disabled page; it is noindex.
  const preview = await page.goto("/b/" + slug + "?preview=1");

  expect(preview?.status()).toBe(200);
  await expect(page.getByTestId("brigade-preview")).toBeVisible();

  await guest.close();
});
