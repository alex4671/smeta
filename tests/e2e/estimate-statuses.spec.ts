import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { signUp, userIdFor } from "./helpers";

type SeedOptions = {
  title: string;
  status?: "draft" | "sent" | "approved" | "archived";
  clientName?: string | null;
  objectName?: string | null;
  createdAt?: Date;
};

function seedEstimate(userId: string, options: SeedOptions): string {
  const db = new Database(E2E_DATABASE_URL);
  const id = randomUUID();
  const createdAt = options.createdAt ?? new Date();

  try {
    db.prepare(
      "insert into estimate (id, user_id, title, status, client_name, object_name, adjustment_kind, adjustment_basis_points, created_at, updated_at) values (?, ?, ?, ?, ?, ?, 'none', 0, ?, ?)",
    ).run(
      id,
      userId,
      options.title,
      options.status ?? "draft",
      options.clientName ?? null,
      options.objectName ?? null,
      createdAt.getTime(),
      createdAt.getTime(),
    );
  } finally {
    db.close();
  }

  return id;
}

function seedMany(
  userId: string,
  count: number,
  statusFor: (index: number) => SeedOptions["status"] = () => "draft",
): void {
  const base = Date.UTC(2026, 0, 1);

  for (let index = 0; index < count; index += 1) {
    seedEstimate(userId, {
      title: `Смета ${String(index).padStart(2, "0")}`,
      status: statusFor(index),
      createdAt: new Date(base + index * 60_000),
    });
  }
}

function cards(page: Page) {
  return page.getByTestId("estimate-card");
}

function countText(page: Page) {
  return page.getByTestId("estimate-count");
}

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

test("searches, filters and pages several dozen estimates on the server", async ({
  page,
}) => {
  const email = await signUp(page);
  const userId = userIdFor(email);

  seedMany(userId, 25, (index) => (index % 4 === 0 ? "approved" : "draft"));
  seedEstimate(userId, {
    title: "Ремонт кухни",
    clientName: "Иван Петров",
    objectName: "Квартира на Ленина",
    createdAt: new Date(Date.UTC(2026, 1, 1)),
  });

  await page.goto("/estimates");

  await expect(countText(page)).toHaveText("Показано 1–20 из 26");
  await expect(cards(page)).toHaveCount(20);

  // The second page is bounded, not the rest of the table.
  await page.getByRole("link", { name: "Дальше" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(countText(page)).toHaveText("Показано 21–26 из 26");
  await expect(cards(page)).toHaveCount(6);

  // Cyrillic search by the client name, case-insensitively, on the server.
  await page.getByLabel("Поиск", { exact: true }).fill("петров");
  await page.getByRole("button", { name: "Показать" }).click();
  await expect(countText(page)).toHaveText("Показано 1–1 из 1");
  await expect(
    page.getByRole("link", { name: "Ремонт кухни", exact: true }),
  ).toBeVisible();

  // A miss explains itself and offers a reset.
  await page.getByLabel("Поиск", { exact: true }).fill("нет такого");
  await page.getByRole("button", { name: "Показать" }).click();
  await expect(page.getByText("Ничего не найдено")).toBeVisible();

  await page.getByRole("link", { name: "Сбросить фильтры" }).click();
  await expect(page).toHaveURL(/\/estimates$/);
  await expect(countText(page)).toHaveText("Показано 1–20 из 26");

  // Status filter, still on the server.
  await page.getByLabel("Статус", { exact: true }).selectOption("approved");
  await page.getByRole("button", { name: "Показать" }).click();
  await expect(countText(page)).toHaveText("Показано 1–7 из 7");
  await expect(cards(page).first().getByText("Согласована")).toBeVisible();
});

test("archives with confirmation and finds the estimate in the archive", async ({
  page,
}) => {
  const email = await signUp(page);
  const userId = userIdFor(email);

  for (const title of ["Смета А", "Смета Б", "Смета В"]) {
    seedEstimate(userId, { title });
  }

  await page.goto("/estimates");
  await expect(cards(page)).toHaveCount(3);

  const second = cards(page).filter({ hasText: "Смета Б" });

  await second.getByRole("button", { name: "В архив" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Убрать смету в архив?")).toBeVisible();

  // Cancelling keeps the estimate in the live list.
  await page.getByRole("button", { name: "Отмена" }).click();
  await expect(cards(page)).toHaveCount(3);

  await second.getByRole("button", { name: "В архив" }).click();
  await page.getByRole("button", { name: "Убрать в архив" }).click();

  await expect(page.getByText("Смета в архиве.")).toBeVisible();
  await expect(cards(page).filter({ hasText: "Смета Б" })).toHaveCount(0);
  await expect(cards(page)).toHaveCount(2);

  await page.getByLabel("Архив", { exact: true }).selectOption("archived");
  await page.getByRole("button", { name: "Показать" }).click();

  const archived = cards(page).filter({ hasText: "Смета Б" });

  await expect(archived).toHaveCount(1);
  await expect(archived.getByText("В архиве")).toBeVisible();

  // Archive is not delete: restoring returns the same estimate.
  await archived.getByRole("button", { name: "Из архива" }).click();
  await page.getByRole("button", { name: "Вернуть из архива" }).click();
  await expect(page.getByText("Смета возвращена.")).toBeVisible();
  await expect(page.getByText("Ничего не найдено")).toBeVisible();

  await page.getByRole("link", { name: "Сбросить фильтры" }).click();
  await expect(cards(page)).toHaveCount(3);
});

test("keeps thirty plus estimates usable on a 360 px phone", async ({
  page,
}) => {
  const email = await signUp(page);
  const userId = userIdFor(email);

  seedMany(userId, 31);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/estimates");

  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
  await expect(countText(page)).toHaveText("Показано 1–20 из 31");
  await expect(cards(page)).toHaveCount(20);
  await expect(page.getByLabel("Поиск", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Статус", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Сортировка", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Дальше" }).click();
  await expect(countText(page)).toHaveText("Показано 21–31 из 31");
  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);

  // The archive control is reachable at thumb size, not hidden by the page.
  await cards(page).first().getByRole("button", { name: "В архив" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Убрать в архив" }).click();
  await expect(page.getByText("Смета в архиве.")).toBeVisible();
});
