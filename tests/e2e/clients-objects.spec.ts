import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { fillInlineField, signOut, signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

async function createBlankEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();

  await expect(page).toHaveURL(ESTIMATE_URL);
  await expect(
    page.getByRole("heading", { name: "Новая смета" }),
  ).toBeVisible();

  return page.url();
}

function waitForSave(page: Page, estimateUrl: string, intent: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes(intent) &&
      response.status() < 500,
  );
}

function waitForPriceSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes("unitPrice=1000") &&
      response.status() < 500,
  );
}

function markSent(estimateId: string): void {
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

test("creates a client, links it to an estimate and shows the card history", async ({
  page,
}) => {
  await signUp(page);

  await page.getByRole("link", { name: "Клиенты" }).click();
  await expect(page).toHaveURL(/\/clients$/);

  await page.getByLabel("Имя клиента", { exact: true }).fill("Иван Петров");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 900 111-22-33");
  await page
    .getByLabel("Следующее действие", { exact: true })
    .fill("Позвонить в пятницу");
  await page.getByRole("button", { name: "Создать клиента" }).click();

  await expect(page.getByText("Клиент создан.")).toBeVisible();
  await page.getByRole("link", { name: "Иван Петров" }).click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  const clientUrl = page.url();
  await expect(page.getByTestId("client-debt")).toHaveText("0 ₽");
  await expect(page.getByText("Позвонить в пятницу")).toBeVisible();

  await page.getByRole("link", { name: "К сметам" }).click();
  const estimateUrl = await createBlankEstimate(page);
  const estimateId = estimateUrl.split("/").at(-1) ?? "";

  await page.getByLabel("Название сметы", { exact: true }).fill("Ремонт кухни");
  const linked = waitForSave(page, estimateUrl, "save-meta");
  await page
    .getByLabel("Клиент в справочнике", { exact: true })
    .selectOption({ label: "Иван Петров" });
  await page.getByLabel("Клиент в справочнике", { exact: true }).blur();
  await linked;

  // Picking the card copies its current values into the document snapshot.
  await expect(page.getByLabel("Заказчик", { exact: true })).toHaveValue(
    "Иван Петров",
  );
  await expect(
    page.getByLabel("Телефон заказчика", { exact: true }),
  ).toHaveValue("+7 900 111-22-33");
  await expect(
    page.getByRole("link", { name: "Карточка клиента" }),
  ).toBeVisible();

  // The site is created inline from the same editor and selected at once.
  await page
    .getByLabel("Название нового объекта", { exact: true })
    .fill("Квартира на Ленина");
  await page
    .getByLabel("Адрес нового объекта", { exact: true })
    .fill("ул. Ленина, 1");
  const objectCreated = waitForSave(page, estimateUrl, "create-object");
  await page.getByRole("button", { name: "Создать объект" }).click();
  await objectCreated;
  await expect(page.getByLabel("Объект", { exact: true })).toHaveValue(
    "Квартира на Ленина",
  );
  await expect(page.getByLabel("Адрес", { exact: true })).toHaveValue(
    "ул. Ленина, 1",
  );
  await expect(
    page.getByRole("link", { name: "Карточка объекта" }),
  ).toBeVisible();

  // One priced line gives the history and the debt a number.
  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();
  const nameSaved = waitForSave(page, estimateUrl, "save-item");
  await fillInlineField(page, "Название", "Поклейка обоев");
  await nameSaved;
  const unitSaved = waitForSave(page, estimateUrl, "save-item");
  await fillInlineField(page, "Единица", "м²");
  await unitSaved;
  const quantitySaved = waitForSave(page, estimateUrl, "save-item");
  await fillInlineField(page, "Количество", "12,5");
  await quantitySaved;
  const itemSaved = waitForPriceSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", "1000");
  await itemSaved;
  await expect(page.getByText("12 500 ₽").first()).toBeVisible();

  // A sent estimate is open, so the interim debt counts its total.
  markSent(estimateId);
  await page.goto(clientUrl);

  await expect(
    page.getByRole("heading", { name: "Иван Петров", level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId("client-debt")).toHaveText("12 500 ₽");
  await expect(page.getByTestId("client-estimate")).toHaveCount(1);
  await expect(
    page.getByTestId("client-estimate").getByText("Ремонт кухни"),
  ).toBeVisible();
  await expect(
    page.getByTestId("client-estimate").getByText("Отправлена"),
  ).toBeVisible();
  await expect(
    page.getByTestId("client-estimate").getByText("12 500 ₽"),
  ).toBeVisible();

  // The object card shows the address, the client and the same estimate.
  await page.getByRole("link", { name: "Квартира на Ленина" }).click();
  await expect(page).toHaveURL(/\/objects\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name: "Квартира на Ленина", level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId("object-debt")).toHaveText("12 500 ₽");
  await expect(page.getByRole("link", { name: "Иван Петров" })).toBeVisible();
  await expect(page.getByTestId("object-estimate")).toHaveCount(1);
});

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
