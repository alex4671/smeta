import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { signUpOnPlan } from "./plan-helpers";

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

function waitForAction(page: Page, estimateUrl: string, intent: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes(intent) &&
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

test("schedule, manual payment, dashboard and client debt stay in sync", async ({
  page,
}) => {
  // A single money-cycle journey that does client, estimate, schedule, payment,
  // dashboard and mobile in one run. Alone it is ~15 s; under three sharded
  // servers the same real work can cross the global 45 s budget. Give this
  // journey headroom instead of retrying it.
  test.slow();

  await signUpOnPlan(page, "pro-monthly");

  // A client card so the estimate can show up in the debt history.
  await page.getByRole("link", { name: "Клиенты" }).click();
  await page.getByLabel("Имя клиента", { exact: true }).fill("Иван Петров");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 900 111-22-33");
  await page.getByRole("button", { name: "Создать клиента" }).click();
  await expect(page.getByText("Клиент создан.")).toBeVisible();
  await page.getByRole("link", { name: "Иван Петров" }).click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  const clientUrl = page.url();

  await page.getByRole("link", { name: "К сметам" }).click();
  const estimateUrl = await createBlankEstimate(page);
  const estimateId = estimateUrl.split("/").at(-1) ?? "";

  await page.getByLabel("Название сметы", { exact: true }).fill("Ремонт кухни");
  const linked = waitForAction(page, estimateUrl, "save-meta");
  await page
    .getByLabel("Клиент в справочнике", { exact: true })
    .selectOption({ label: "Иван Петров" });
  await page.getByLabel("Клиент в справочнике", { exact: true }).blur();
  await linked;

  // An object makes the dashboard group readable.
  await page
    .getByLabel("Название нового объекта", { exact: true })
    .fill("Квартира на Ленина");
  await page
    .getByLabel("Адрес нового объекта", { exact: true })
    .fill("ул. Ленина, 1");
  const objectCreated = waitForAction(page, estimateUrl, "create-object");
  await page.getByRole("button", { name: "Создать объект" }).click();
  await objectCreated;

  // One priced line: 12,5 × 1 000 ₽ = 12 500 ₽.
  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  const sectionAdded = waitForAction(page, estimateUrl, "add-section");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await sectionAdded;
  await page.getByRole("button", { name: "Добавить позицию" }).click();
  await page.getByLabel("Название", { exact: true }).fill("Поклейка обоев");
  await page.getByRole("combobox", { name: /Единица/ }).fill("м²");
  await page.getByLabel("Количество", { exact: true }).fill("12,5");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");
  const itemSaved = waitForAction(page, estimateUrl, "save-item");
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await itemSaved;
  await expect(page.getByTestId("estimate-client-total")).toHaveText(
    "12 500 ₽",
  );

  // The plan deliberately does not add up to the estimate: 12 000 vs 12 500.
  await page.getByTestId("payments-panel").scrollIntoViewIfNeeded();
  await page.getByLabel("Вид этапа", { exact: true }).selectOption("advance");
  await page.getByLabel("Сумма этапа", { exact: true }).fill("5000");
  await page
    .getByLabel("Дата ожидания этапа", { exact: true })
    .fill("2030-01-01");
  const firstMilestone = waitForAction(page, estimateUrl, "add-milestone");
  await page.getByRole("button", { name: "Добавить этап оплаты" }).click();
  await firstMilestone;

  // Wait for the action's revalidation to render before filling the next
  // stage: otherwise the controlled inputs are reset under load and the
  // second click submits an empty form.
  await expect(page.getByTestId("milestone-row")).toHaveCount(1);

  await page.getByLabel("Вид этапа", { exact: true }).selectOption("final");
  await page.getByLabel("Сумма этапа", { exact: true }).fill("7000");
  await page
    .getByLabel("Дата ожидания этапа", { exact: true })
    .fill("2020-01-01");
  const secondMilestone = waitForAction(page, estimateUrl, "add-milestone");
  await page.getByRole("button", { name: "Добавить этап оплаты" }).click();
  await secondMilestone;

  await expect(page.getByTestId("milestone-row")).toHaveCount(2);
  await expect(page.getByTestId("payments-received")).toHaveText("0 ₽");
  await expect(page.getByTestId("payments-expected")).toHaveText("5 000 ₽");
  await expect(page.getByTestId("payments-overdue")).toHaveText("7 000 ₽");
  await expect(page.getByTestId("payments-debt")).toHaveText("12 500 ₽");
  await expect(
    page.getByText("Сумма этапов меньше сметы на 500 ₽"),
  ).toBeVisible();

  // A manual transfer is allocated to the past due stage first.
  await page.getByLabel("Сумма платежа", { exact: true }).fill("6000");
  await page.getByLabel("Дата платежа", { exact: true }).fill("2026-01-15");
  await page.getByLabel("Способ", { exact: true }).selectOption("transfer");
  await page
    .getByLabel("Комментарий", { exact: true })
    .fill("Перевод на карту");
  const paymentAdded = waitForAction(page, estimateUrl, "add-payment");
  await page.getByRole("button", { name: "Записать платёж" }).click();
  await paymentAdded;

  await expect(page.getByTestId("payment-row")).toHaveCount(1);
  await expect(page.getByTestId("payment-row")).toContainText("6 000 ₽");
  await expect(page.getByTestId("payment-row")).toContainText(
    "Перевод на карту",
  );
  await expect(page.getByTestId("payments-received")).toHaveText("6 000 ₽");
  await expect(page.getByTestId("payments-expected")).toHaveText("5 000 ₽");
  await expect(page.getByTestId("payments-overdue")).toHaveText("1 000 ₽");
  await expect(page.getByTestId("payments-debt")).toHaveText("6 500 ₽");

  // Only an open estimate is a debt; the payment reduces the client card.
  markSent(estimateId);
  await page.goto(clientUrl);
  await expect(page.getByTestId("client-debt")).toHaveText("6 500 ₽");

  // The dashboard carries the same four numbers, grouped by object.
  await page.goto("/dashboard");
  await expect(page.getByTestId("money-received")).toHaveText("6 000 ₽");
  await expect(page.getByTestId("money-expected")).toHaveText("5 000 ₽");
  await expect(page.getByTestId("money-overdue")).toHaveText("1 000 ₽");
  await expect(page.getByTestId("money-debt")).toHaveText("6 500 ₽");
  await expect(page.getByTestId("money-object")).toHaveCount(1);
  await expect(page.getByTestId("money-object")).toContainText(
    "Квартира на Ленина",
  );

  // The panel stays readable on a 360 px phone.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(estimateUrl);
  await expect(page.getByTestId("payments-panel")).toBeVisible();
  await expect(page.getByTestId("milestone-row")).toHaveCount(2);
  expect(await hasHorizontalOverflow(page)).toBeLessThanOrEqual(1);
});
