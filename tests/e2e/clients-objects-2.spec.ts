import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { signOut, signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

export async function createBlankEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();

  await expect(page).toHaveURL(ESTIMATE_URL);
  await expect(
    page.getByRole("heading", { name: "Новая смета" }),
  ).toBeVisible();

  return page.url();
}

export function waitForSave(page: Page, estimateUrl: string, intent: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes(intent) &&
      response.status() < 500,
  );
}

export function waitForPriceSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes("unitPrice=1000") &&
      response.status() < 500,
  );
}

export function markSent(estimateId: string): void {
  const db = new Database(E2E_DATABASE_URL);

  try {
    db.prepare("update estimate set status = 'sent' where id = ?").run(
      estimateId,
    );
  } finally {
    db.close();
  }
}

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

test("warns about a duplicate client name without merging and stays readable at 360 px", async ({
  page,
}) => {
  await signUp(page);
  await page.goto("/clients");

  await page.getByLabel("Имя клиента", { exact: true }).fill("Иван Петров");
  await page.getByRole("button", { name: "Создать клиента" }).click();
  await expect(page.getByText("Клиент создан.")).toBeVisible();

  await page.getByLabel("Имя клиента", { exact: true }).fill(" иван петров ");
  await page.getByRole("button", { name: "Создать клиента" }).click();

  await expect(page.getByText("Похожие имена")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "иван петров", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("client-card")).toHaveCount(2);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/clients");

  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("client-card")).toHaveCount(2);
  await expect(page.getByLabel("Поиск", { exact: true })).toBeVisible();
});

test("answers another user's client and object cards with 404", async ({
  page,
}) => {
  await signUp(page);
  await page.goto("/clients");

  await page.getByLabel("Имя клиента", { exact: true }).fill("Чужой клиент");
  await page.getByRole("button", { name: "Создать клиента" }).click();
  await page.getByRole("link", { name: "Чужой клиент" }).click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  const clientUrl = page.url();

  await page.goto("/objects");
  await page
    .getByLabel("Название объекта", { exact: true })
    .fill("Чужой объект");
  await page.getByRole("button", { name: "Создать объект" }).click();
  await page.getByRole("link", { name: "Чужой объект" }).click();
  await expect(page).toHaveURL(/\/objects\/[0-9a-f-]{36}$/);
  const objectUrl = page.url();

  await signOut(page);
  await signUp(page);

  const foreignClient = await page.goto(clientUrl);
  expect(foreignClient?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();

  const foreignObject = await page.goto(objectUrl);
  expect(foreignObject?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();

  const missing = await page.goto("/clients/" + randomUUID());
  expect(missing?.status()).toBe(404);
});
