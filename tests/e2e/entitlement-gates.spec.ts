import { expect, test, type Page } from "@playwright/test";

import { inlineField, openTab, signUp } from "./helpers";
import { signUpOnPlan } from "./plan-helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function createEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page.getByLabel("Название сметы", { exact: true }).fill("Гейт тарифа");
  const metaSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Название сметы", { exact: true }).blur();
  await metaSaved;

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(inlineField(page, "Раздел")).toHaveText("Работы");

  return estimateUrl;
}

async function createShareLink(page: Page): Promise<string> {
  // The link block lives on the estimate tab.
  await openTab(page, "Смета");
  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });

  await expect(shareInput).toBeVisible();

  return new URL(await shareInput.inputValue()).pathname;
}

test("Free keeps reading but the paid writes and public decisions are refused", async ({
  page,
  browser,
}) => {
  await signUp(page);
  const estimateUrl = await createEstimate(page);

  // The editor explains each paid capability instead of rendering its form.
  await expect(page.getByTestId("plan-gate-variants")).toBeVisible();
  await expect(page.getByTestId("budget-variants")).toHaveCount(0);

  await openTab(page, "Деньги");
  await expect(page.getByTestId("plan-gate-materials")).toBeVisible();
  await expect(page.getByTestId("plan-gate-payments").first()).toBeVisible();
  await expect(page.getByTestId("plan-gate-act")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Сформировать акт" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Выставить счёт" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Записать платёж" }),
  ).toHaveCount(0);

  await openTab(page, "Согласование");
  await expect(page.getByTestId("plan-gate-approval")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Сформировать договор" }),
  ).toHaveCount(0);

  await openTab(page, "Работы");
  await expect(page.getByTestId("plan-gate-photos")).toBeVisible();
  await expect(page.getByTestId("photo-upload")).toHaveCount(0);

  // A hand-written POST cannot skip the UI: the action re-reads the plan.
  const invoiceAttempt = await page.request.post(estimateUrl + ".data", {
    headers: { accept: "application/json" },
    form: {
      intent: "issue-invoice",
      documentDate: "2026-12-04",
      purpose: "Оплата по смете",
    },
  });

  expect(invoiceAttempt.status()).toBe(402);
  expect(await invoiceAttempt.text()).toContain('"feature","payments"');

  const actAttempt = await page.request.post(estimateUrl + ".data", {
    headers: { accept: "application/json" },
    form: { intent: "issue-act" },
  });

  expect(actAttempt.status()).toBe(402);
  expect(await actAttempt.text()).toContain('"feature","act"');

  const sharePath = await createShareLink(page);
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  const open = await guestPage.goto(sharePath);

  expect(open?.status()).toBe(200);
  await expect(guestPage.getByTestId("public-total")).toBeVisible();
  await expect(
    guestPage.getByTestId("public-approval-unavailable"),
  ).toBeVisible();
  await expect(
    guestPage.getByRole("button", { name: "Согласовать смету" }),
  ).toHaveCount(0);
  await expect(
    guestPage.getByRole("button", { name: "Оплатить картой" }),
  ).toHaveCount(0);
  await expect(
    guestPage.getByTestId("public-variant-form-standard"),
  ).toHaveCount(0);

  // The public action rejects a crafted paid intent even though GET is fine.
  const craftedApproval = await guestPage.request.post(sharePath + ".data", {
    headers: { accept: "application/json" },
    form: {
      intent: "approve",
      name: "Мария Иванова",
      phone: "+7 900 222-33-44",
      consent: "yes",
    },
  });

  expect(craftedApproval.status()).toBe(402);
  expect(await craftedApproval.text()).toContain('"feature","approval"');

  const craftedPayment = await guestPage.request.post(sharePath + ".data", {
    headers: { accept: "application/json" },
    form: { intent: "pay" },
  });

  expect(craftedPayment.status()).toBe(402);
  expect(await craftedPayment.text()).toContain('"feature","payments"');

  await guest.close();
});

test("Pro keeps the paid forms and lets the customer decide publicly", async ({
  page,
  browser,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  const estimateUrl = await createEstimate(page);

  await expect(page.getByTestId("budget-variants")).toBeVisible();
  await expect(page.getByTestId("plan-gate-variants")).toHaveCount(0);

  await openTab(page, "Деньги");
  await expect(page.getByTestId("payments-panel")).toBeVisible();
  await expect(page.getByTestId("invoices-panel")).toBeVisible();
  await expect(page.getByTestId("acts-panel")).toBeVisible();
  await expect(page.getByTestId("material-facts-panel")).toBeVisible();

  await openTab(page, "Работы");
  await expect(page.getByTestId("photo-upload")).toBeVisible();

  await openTab(page, "Согласование");
  await expect(
    page.getByRole("button", { name: "Сформировать договор" }),
  ).toBeVisible();

  const sharePath = await createShareLink(page);
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  const open = await guestPage.goto(sharePath);

  expect(open?.status()).toBe(200);
  await expect(
    guestPage.getByRole("button", { name: "Согласовать смету" }),
  ).toBeVisible();
  await expect(
    guestPage.getByTestId("public-variant-form-standard"),
  ).toBeVisible();

  void estimateUrl;

  await guest.close();
});
