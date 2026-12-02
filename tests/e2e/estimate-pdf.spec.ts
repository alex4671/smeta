import { expect, test, type Page } from "@playwright/test";

import { signOut, signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;
const LOGO =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function createBlankEstimate(page: Page): Promise<string> {
  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();

  await expect(page).toHaveURL(ESTIMATE_URL);

  return page.url();
}

test("the owner downloads a PDF with a Cyrillic-safe name", async ({
  page,
}) => {
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);

  await expect(page.getByRole("link", { name: "Скачать PDF" })).toBeVisible();

  const response = await page.request.get(estimateUrl + "/pdf");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  expect(response.headers()["content-disposition"]).toContain(
    "filename*=UTF-8''",
  );

  const body = await response.body();

  expect(body.subarray(0, 5).toString()).toBe("%PDF-");
  expect(body.length).toBeGreaterThan(2_000);
  expect(Number(response.headers()["content-length"])).toBe(body.length);

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Скачать PDF" }).click();

  expect((await download).suggestedFilename()).toBe(
    "Смета-" + new Date().toISOString().slice(0, 10) + ".pdf",
  );
});

test("HEAD answers with headers and no body", async ({ page }) => {
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);

  const response = await page.request.head(estimateUrl + "/pdf");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  expect((await response.body()).length).toBe(0);
});

test("redirects a guest from the PDF to the login page", async ({ page }) => {
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);

  await signOut(page);
  await page.goto(estimateUrl + "/pdf");

  await expect(page).toHaveURL(/\/login$/);
});

test("answers a foreign or unknown PDF with 404", async ({ page }) => {
  await signUp(page);
  const foreignUrl = await createBlankEstimate(page);

  await signOut(page);
  await signUp(page);

  const foreign = await page.request.get(foreignUrl + "/pdf");
  expect(foreign.status()).toBe(404);

  const unknown = await page.request.get("/estimates/missing-estimate/pdf");
  expect(unknown.status()).toBe(404);
});

test("saves the contractor profile and its logo", async ({ page }) => {
  await signUp(page);

  await page.getByRole("link", { name: "Профиль исполнителя" }).click();
  await expect(page).toHaveURL(/\/profile$/);

  await page.getByLabel("Название исполнителя").fill("Бригада Ивана");
  await page.getByLabel("Телефон").fill("+7 900 111-22-33");
  await page.getByLabel("Электронная почта").fill("brigada@example.com");
  await page.getByLabel("Адрес").fill("г. Москва, ул. Строителей, 7");
  await page.getByRole("button", { name: "Сохранить профиль" }).click();

  await expect(page.getByText("Профиль сохранён.")).toBeVisible();

  await page.locator("#logo-file").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: Buffer.from(LOGO, "base64"),
  });
  await page.getByRole("button", { name: "Загрузить логотип" }).click();

  await expect(page.getByText("Логотип сохранён.")).toBeVisible();
  await expect(page.getByAltText("Текущий логотип")).toBeVisible();

  await page.getByRole("button", { name: "Удалить логотип" }).click();

  await expect(page.getByText("Логотип удалён.")).toBeVisible();
  await expect(page.getByText("Логотип пока не загружен.")).toBeVisible();
});
