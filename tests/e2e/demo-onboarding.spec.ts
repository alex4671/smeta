import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;
const DEMO_STORAGE_KEY = "smeta:demo-draft:v1";

function anonymousDraft(title: string) {
  return {
    version: 1,
    title,
    number: null,
    documentDate: null,
    validUntil: null,
    clientName: null,
    clientPhone: null,
    objectName: null,
    address: null,
    note: null,
    sections: [
      {
        id: "section-1",
        title: "Работы",
        items: [
          {
            id: "item-1",
            name: "Проверочная работа",
            unit: "шт.",
            quantityMilli: 1000,
            unitPriceMinor: 10000,
          },
        ],
      },
    ],
  };
}

function countEstimatesWithTitle(title: string): number {
  const db = new Database(E2E_DATABASE_URL);

  try {
    const row = db
      .prepare("select count(*) as total from estimate where title = ?")
      .get(title) as { total: number };

    return row.total;
  } finally {
    db.close();
  }
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

test("the demo recomputes totals, adds and removes lines, then offers signup with the draft kept", async ({
  page,
}) => {
  await page.goto("/demo");

  await expect(
    page.getByRole("heading", { name: "Демо-редактор сметы" }),
  ).toBeVisible();

  const total = page.getByLabel("Итого по смете");
  const initialTotal = await total.innerText();

  await expect(page.getByLabel("Количество", { exact: true })).toHaveCount(10);

  const quantity = page.getByLabel("Количество", { exact: true }).first();
  await quantity.fill("100");
  await expect(total).not.toHaveText(initialTotal);

  // Add a line to the first section and remove it again: the document is a
  // normal editable list, not a screenshot of one.
  const names = page.getByLabel("Название", { exact: true });
  await expect(names).toHaveCount(10);
  await page.getByRole("button", { name: "Добавить позицию" }).first().click();
  await expect(names).toHaveCount(11);

  // The new row is the third delete button: the first section starts with two
  // lines, and the new line is appended right after them.
  await page.getByRole("button", { name: "Удалить позицию" }).nth(2).click();
  await expect(names).toHaveCount(10);

  await page.getByRole("button", { name: "Сохранить" }).click();

  const dialog = page.getByRole("dialog");

  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/вводить заново не нужно/)).toBeVisible();

  const stored = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    DEMO_STORAGE_KEY,
  );

  expect(stored).toContain("Демонтаж старых обоев");
  expect(stored).toContain("100");

  await dialog.getByRole("link", { name: "Создать аккаунт" }).click();

  await expect(page).toHaveURL(/\/signup\?demo=1$/);
  await expect(page.getByText("Демо-смета останется в браузере")).toBeVisible();
});

test("an anonymous POST to the demo creates no estimate row", async ({
  request,
}) => {
  const title = "Анонимная демо " + randomUUID();
  const response = await request.post("/demo", {
    form: {
      intent: "save-demo",
      payload: JSON.stringify(anonymousDraft(title)),
    },
    maxRedirects: 0,
  });

  expect(response.status()).toBe(302);
  expect(response.headers()["location"]).toBe("/signup?demo=1");
  expect(countEstimatesWithTitle(title)).toBe(0);
});

test("the onboarding checklist keeps its progress across reloads and a PDF download", async ({
  page,
}) => {
  await signUp(page);

  await expect(
    page.getByRole("heading", { name: "Первый запуск" }),
  ).toBeVisible();

  const firstEstimateStep = page
    .getByRole("listitem")
    .filter({ hasText: "Создайте первую смету" });

  await expect(firstEstimateStep.getByText("Осталось")).toBeVisible();

  await page
    .getByRole("button", { name: "Создать из шаблона «Ремонт квартиры»" })
    .click();

  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page.goto("/dashboard");
  await expect(
    firstEstimateStep.getByText("Готово", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    firstEstimateStep.getByText("Готово", { exact: true }),
  ).toBeVisible();

  const pdf = await page.request.get(estimateUrl + "/pdf");

  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");

  await page.goto("/dashboard");

  const pdfStep = page
    .getByRole("listitem")
    .filter({ hasText: "Скачайте PDF" });

  await expect(pdfStep.getByText("Готово", { exact: true })).toBeVisible();
});

test("the demo fits 360 px and keeps numeric inputs on the decimal keypad", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/demo");

  await expect(
    page.getByRole("heading", { name: "Демо-редактор сметы" }),
  ).toBeVisible();

  const quantity = page.getByLabel("Количество", { exact: true }).first();
  const price = page.getByLabel("Цена, ₽", { exact: true }).first();

  await expect(quantity).toHaveAttribute("inputmode", "decimal");
  await expect(price).toHaveAttribute("inputmode", "decimal");

  await page
    .getByLabel("Название", { exact: true })
    .first()
    .fill("Демонтаж старых обоев с подготовкой поверхности под покраску");

  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
});

test("the landing sends a visitor to the demo without registration", async ({
  page,
}) => {
  await page.goto("/");

  await page.getByRole("link", { name: "Попробовать без регистрации" }).click();

  await expect(page).toHaveURL(/\/demo$/);
  await expect(
    page.getByRole("heading", { name: "Демо-редактор сметы" }),
  ).toBeVisible();
});
