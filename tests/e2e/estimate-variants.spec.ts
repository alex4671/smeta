import { expect, test, type Page } from "@playwright/test";

import { fillInlineField, inlineField, openTab } from "./helpers";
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
  await page.goto("/profile");
  await page.getByLabel("Название исполнителя").fill("Бригада Ивана");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 900 111-22-33");
  await page.getByRole("button", { name: "Сохранить профиль" }).click();
  await expect(page.getByText("Профиль сохранён.")).toBeVisible();

  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();

  await page
    .getByLabel("Название сметы", { exact: true })
    .fill("Три варианта ремонта");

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

async function addLine(
  page: Page,
  estimateUrl: string,
  name: string,
  price: string,
  group: "Общий для всех" | "Стандарт" | "Комфорт" | "Премиум",
) {
  const before = await page
    .getByRole("button", { name: "Цена, ₽", exact: true })
    .count();

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  await expect(
    page.getByRole("button", { name: "Цена, ₽", exact: true }),
  ).toHaveCount(before + 1);

  const nameSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Название", name, { last: true });
  await nameSaved;
  const unitSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Единица", "м²", { last: true });
  await unitSaved;
  const quantitySaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Количество", "1", { last: true });
  await quantitySaved;
  const priceSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", price, { last: true });
  await priceSaved;

  await page
    .locator('summary[aria-label="Дополнительные поля позиции"]')
    .last()
    .click();
  const groupSaved = waitForSave(page, estimateUrl);
  await page
    .getByLabel("Вариант бюджета", { exact: true })
    .last()
    .selectOption({ label: group });
  await groupSaved;
  await page
    .locator('summary[aria-label="Дополнительные поля позиции"]')
    .last()
    .click();
}

test("three variants, the customer's choice and the approval evidence", async ({
  page,
  browser,
}) => {
  await signUpOnPlan(page, "pro-monthly");
  const estimateUrl = await createEstimate(page);

  await addLine(page, estimateUrl, "Базовая плитка", "1000", "Стандарт");
  await addLine(page, estimateUrl, "Плитка комфорт", "2000", "Комфорт");
  await addLine(page, estimateUrl, "Плитка премиум", "3000", "Премиум");
  await addLine(page, estimateUrl, "Затирка", "500", "Общий для всех");

  // All three offers are visible side by side; the active one is standard.
  await expect(page.getByTestId("variant-standard")).toContainText("1 500 ₽");
  await expect(page.getByTestId("variant-comfort")).toContainText("2 500 ₽");
  await expect(page.getByTestId("variant-premium")).toContainText("3 500 ₽");
  await expect(page.getByTestId("estimate-client-total")).toHaveText("1 500 ₽");

  const switched = waitForSave(page, estimateUrl);
  await page.getByTestId("variant-comfort").click();
  await switched;

  await expect(page.getByTestId("variant-comfort")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("estimate-client-total")).toHaveText("2 500 ₽");

  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });

  await expect(shareInput).toBeVisible();

  const sharePath = new URL(await shareInput.inputValue()).pathname;
  const guest = await browser.newContext();

  await guest.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.91" });

  const guestPage = await guest.newPage();

  await guestPage.setViewportSize({ width: 390, height: 844 });
  await guestPage.goto(sharePath);

  await expect(guestPage.getByTestId("public-variant-comfort")).toContainText(
    "2 500 ₽",
  );
  await expect(guestPage.getByTestId("public-variant-premium")).toContainText(
    "3 500 ₽",
  );
  await expect(guestPage.getByTestId("public-total")).toHaveText("2 500 ₽");

  const chosen = guestPage.waitForResponse(
    (response) =>
      response.url().includes("/s/") &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );

  await guestPage.getByTestId("public-variant-premium").click();
  await chosen;

  await expect(guestPage.getByTestId("public-variant-premium")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(guestPage.getByTestId("public-total")).toHaveText("3 500 ₽");

  // The choice is saved: a reload shows the same offer, and so does the owner.
  await guestPage.reload();
  await expect(guestPage.getByTestId("public-variant-premium")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.reload();
  await expect(page.getByTestId("variant-premium")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("estimate-client-total")).toHaveText("3 500 ₽");

  await guestPage.getByRole("button", { name: "Согласовать смету" }).click();

  const dialog = guestPage.getByRole("dialog");

  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Имя", { exact: true }).fill("Мария Иванова");
  await dialog.getByLabel("Телефон", { exact: true }).fill("+7 900 222-33-44");
  await dialog.locator('input[name="consent"]').check();
  await dialog
    .getByRole("button", { name: "Согласовать", exact: true })
    .click();
  await expect(guestPage.getByTestId("public-approval-status")).toContainText(
    "Смета согласована",
  );

  // The approved variant is part of the evidence the owner sees.
  await page.reload();
  await expect(page.getByTestId("estimate-status")).toHaveText("Согласована");
  await openTab(page, "Согласование");
  await expect(page.getByTestId("approval-variant")).toHaveText(
    "Вариант: Премиум",
  );

  // After approval the sum is frozen for both sides.
  await openTab(page, "Смета");
  await expect(page.getByTestId("variant-locked")).toBeVisible();
  await expect(page.getByTestId("variant-standard")).toBeDisabled();

  await guestPage.reload();
  await expect(guestPage.getByTestId("public-variant-locked")).toBeVisible();
  await expect(guestPage.getByTestId("public-variant-standard")).toBeDisabled();

  await guest.close();
});
