import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { fillInlineField, inlineField, signUp } from "./helpers";

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function createEstimateWithContent(page: Page): Promise<string> {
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
    .fill("Ремонт квартиры");
  await page.getByLabel("Заказчик", { exact: true }).fill("Иван Петров");
  await page
    .getByLabel("Примечание", { exact: true })
    .fill("Цены действительны две недели.");

  const metaSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Примечание", { exact: true }).blur();
  await metaSaved;
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill("Работы");
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await expect(inlineField(page, "Раздел")).toHaveText("Работы");

  await page.getByRole("button", { name: "Добавить позицию" }).click();
  const nameSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Название", "Поклейка обоев");
  await nameSaved;
  const unitSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Единица", "м²");
  await unitSaved;
  const quantitySaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Количество", "12,5");
  await quantitySaved;
  const itemSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", "1000");
  await itemSaved;
  await expect(page.getByText("12 500 ₽").first()).toBeVisible();

  return estimateUrl;
}

test("a customer opens the link without cookies, downloads the PDF and loses access after revoke", async ({
  page,
  browser,
}) => {
  await signUp(page);
  await createEstimateWithContent(page);

  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });
  await expect(shareInput).toBeVisible();

  const shareUrl = await shareInput.inputValue();
  const sharePath = new URL(shareUrl).pathname;

  expect(shareUrl).toMatch(
    /^https?:\/\/.+\/s\/v2\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{23}$/,
  );
  await expect(page.getByText("Ссылка активна")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Перевыпустить" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Отозвать" })).toBeVisible();

  // The signed link is reconstructible: a reload shows the same address, so
  // the QR in a re-downloaded PDF keeps pointing at the same living page.
  await page.reload();
  await expect(page.getByText("Ссылка активна")).toBeVisible();
  await expect(
    page.getByLabel("Ссылка для заказчика", { exact: true }),
  ).toHaveValue(shareUrl);

  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  // The customer opens the link from a phone: the page must not scroll sideways.
  await guestPage.setViewportSize({ width: 375, height: 812 });

  const response = await guestPage.goto(sharePath);

  expect(response?.status()).toBe(200);
  expect(response?.headers()["cache-control"]).toBe("no-store");
  expect(response?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  await expect(guestPage.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex, nofollow",
  );

  await expect(
    guestPage.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();
  await expect(guestPage.getByText("Иван Петров")).toBeVisible();
  await expect(guestPage.getByText("12 500 ₽").first()).toBeVisible();
  await expect(guestPage.getByText("Поклейка обоев")).toBeVisible();
  await expect(
    guestPage.getByText("Цены действительны две недели."),
  ).toBeVisible();

  const overflow = await guestPage.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);

  const call = guestPage.getByRole("link", { name: "Позвонить" });

  await expect(call).toBeVisible();
  await expect(call).toHaveAttribute("href", "tel:+79001112233");

  const pdf = await guestPage.request.get(sharePath + "/pdf");

  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect(pdf.headers()["cache-control"]).toBe("no-store");
  expect(pdf.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  const download = guestPage.waitForEvent("download");
  await guestPage.getByRole("link", { name: "Скачать PDF" }).click();

  expect((await download).suggestedFilename()).toBe(
    "Смета-" + new Date().toISOString().slice(0, 10) + ".pdf",
  );

  // The modal asks first: cancelling keeps the same working link.
  await page.getByRole("button", { name: "Отозвать", exact: true }).click();

  const revokeDialog = page.getByRole("dialog");

  await expect(revokeDialog).toBeVisible();
  await revokeDialog.getByRole("button", { name: "Отмена" }).click();
  await expect(revokeDialog).toBeHidden();
  await expect(page.getByText("Ссылка активна")).toBeVisible();
  await expect(
    page.getByLabel("Ссылка для заказчика", { exact: true }),
  ).toHaveValue(shareUrl);
  expect((await guestPage.goto(sharePath))?.status()).toBe(200);

  // Confirmation is irreversible and closes both the page and the file.
  await page.getByRole("button", { name: "Отозвать", exact: true }).click();
  await expect(revokeDialog).toBeVisible();
  await revokeDialog.getByRole("button", { name: "Отозвать ссылку" }).click();
  await expect(page.getByText("Ссылка не создана")).toBeVisible();

  const revokedPage = await guestPage.goto(sharePath);

  expect(revokedPage?.status()).toBe(404);
  expect(await guestPage.textContent("body")).not.toContain("Ремонт квартиры");

  const revokedPdf = await guestPage.request.get(sharePath + "/pdf");

  expect(revokedPdf.status()).toBe(404);

  const unknownToken = "a".repeat(43);
  const unknownPage = await guestPage.goto("/s/" + unknownToken);

  expect(unknownPage?.status()).toBe(404);

  const unknownPdf = await guestPage.request.get("/s/" + unknownToken + "/pdf");

  expect(unknownPdf.status()).toBe(404);

  await guest.close();
});

function withDatabase<T>(run: (db: Database.Database) => T): T {
  const db = new Database(E2E_DATABASE_URL);

  try {
    return run(db);
  } finally {
    db.close();
  }
}

function estimateIdFrom(url: string): string {
  const id = new URL(url).pathname.split("/").filter(Boolean).pop();

  if (!id) throw new Error("Нет идентификатора сметы в " + url);

  return id;
}

test("shares through WhatsApp and Telegram and shows the view aggregate", async ({
  page,
  browser,
}) => {
  await signUp(page);
  await createEstimateWithContent(page);

  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });
  await expect(shareInput).toBeVisible();

  const shareUrl = await shareInput.inputValue();
  const sharePath = new URL(shareUrl).pathname;

  const whatsapp = page.getByRole("link", {
    name: "Отправить в WhatsApp",
  });

  await expect(whatsapp).toBeVisible();

  const whatsappHref = await whatsapp.getAttribute("href");
  const whatsappText = decodeURIComponent(
    new URL(whatsappHref!).searchParams.get("text")!,
  );

  expect(whatsappHref).toMatch(/^https:\/\/wa\.me\/\?text=/);
  expect(whatsappText).toContain("Ремонт квартиры");
  expect(whatsappText).toContain("12 500 ₽");
  expect(whatsappText).toContain(shareUrl);

  const telegram = page.getByRole("link", {
    name: "Отправить в Telegram",
  });

  await expect(telegram).toBeVisible();

  const telegramHref = await telegram.getAttribute("href");
  const telegramUrl = new URL(telegramHref!);

  expect(telegramUrl.origin + telegramUrl.pathname).toBe(
    "https://t.me/share/url",
  );
  expect(telegramUrl.searchParams.get("url")).toBe(shareUrl);
  expect(telegramUrl.searchParams.get("text")).toContain("Ремонт квартиры");
  expect(telegramUrl.searchParams.get("text")).toContain("12 500 ₽");

  await expect(page.getByTestId("share-view-count")).toHaveText("0 раз");

  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  expect((await guestPage.goto(sharePath))?.status()).toBe(200);
  expect((await guestPage.reload())?.status()).toBe(200);

  // The owner sees events, not a mutable counter: two openings are two rows.
  await page.reload();
  await expect(page.getByTestId("share-view-count")).toHaveText("2 раза");
  await expect(
    page.getByText(/Последний раз: \d{2}\.\d{2}\.\d{4}/),
  ).toBeVisible();

  await guest.close();
});

test("an expired link answers 404 on the page and the PDF", async ({
  page,
  browser,
}) => {
  await signUp(page);
  const estimateUrl = await createEstimateWithContent(page);

  await page.getByLabel("Срок ссылки").selectOption("7");
  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });
  await expect(shareInput).toBeVisible();

  const shareUrl = await shareInput.inputValue();
  const sharePath = new URL(shareUrl).pathname;
  const estimateId = estimateIdFrom(estimateUrl);

  const storedExpiry = withDatabase((db) =>
    db
      .prepare(
        "select expires_at as expiresAt from share_link where estimate_id = ? and revoked_at is null",
      )
      .get(estimateId),
  ) as { expiresAt: number } | undefined;

  expect(storedExpiry?.expiresAt).toBeGreaterThan(Date.now());

  await expect(
    page.getByText(/Действует до \d{2}\.\d{2}\.\d{4}/),
  ).toBeVisible();

  // Move the stored deadline into the past: the server, not the panel, decides.
  withDatabase((db) => {
    db.prepare(
      "update share_link set expires_at = ? where estimate_id = ? and revoked_at is null",
    ).run(Date.now() - 60_000, estimateId);
  });

  const guest = await browser.newContext();
  const guestPage = await guest.newPage();

  expect((await guestPage.goto(sharePath))?.status()).toBe(404);
  expect(await guestPage.textContent("body")).not.toContain("Ремонт квартиры");

  const pdf = await guestPage.request.get(sharePath + "/pdf");

  expect(pdf.status()).toBe(404);

  await page.reload();
  await expect(page.getByText("Ссылка не создана")).toBeVisible();

  await guest.close();
});
