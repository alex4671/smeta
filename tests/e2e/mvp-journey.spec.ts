import { expect, test, type Page } from "@playwright/test";

import { seedSubscription } from "./billing-helpers";
import { fillInlineField, inlineField, signUp } from "./helpers";
import { pdfText } from "./pdf-text";

/**
 * The MVP in one sitting: a new contractor saves their contacts, builds an
 * estimate from a template, corrects a line, downloads the PDF, sends the
 * customer a link, revokes it, meets the free limit, and sees the paid plan
 * remove the service line from both the page and the file.
 */

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;
const SERVICE_LINE = "Сделано в Смете";

function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

async function estimateHrefs(page: Page): Promise<string[]> {
  return page
    .locator('a[href^="/estimates/"]')
    .evaluateAll((links) =>
      links
        .map((link) => link.getAttribute("href") ?? "")
        .filter((href) => /^\/estimates\/[0-9a-f-]{36}$/.test(href)),
    );
}

test("a free account carries an estimate from a template to a revoked link, then Pro clears the service line", async ({
  page,
  browser,
}) => {
  // Signup, profile, template, edits, PDF, share, revoke and a Pro upgrade.
  // A full journey does not fit the default 30s budget under load; the
  // responsive pass already uses the same tripled budget.
  test.slow();

  const email = await signUp(page);

  // 1. The contractor's contacts travel with every document.
  await page.goto("/profile");
  await page.getByLabel("Название исполнителя").fill("Бригада Ивана");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 900 111-22-33");
  await page.getByLabel("Электронная почта").fill("brigada@example.com");
  await page.getByRole("button", { name: "Сохранить профиль" }).click();
  await expect(page.getByText("Профиль сохранён.")).toBeVisible();

  // 2. The first visit to the list is an empty state with both ways forward.
  await page.goto("/estimates");
  await expect(page.getByText("Пока нет смет")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Создать из шаблона" }),
  ).toBeVisible();

  // 3. A template arrives as real, editable rows.
  await page.getByRole("link", { name: "Создать из шаблона" }).click();
  await expect(page).toHaveURL(/\/estimates\/new$/);
  await page
    .getByRole("button", { name: "Создать из шаблона «Ремонт квартиры»" })
    .click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();
  await expect(page.getByText("225 000 ₽").first()).toBeVisible();

  // 4. Fill the customer and correct one line; the total follows the line.
  await page.getByLabel("Заказчик", { exact: true }).fill("Иван Петров");
  await page
    .getByLabel("Примечание", { exact: true })
    .fill("Цены действительны две недели.");

  const metaSaved = waitForSave(page, estimateUrl);
  await page.getByLabel("Примечание", { exact: true }).blur();
  await metaSaved;

  const lineSaved = waitForSave(page, estimateUrl);
  await fillInlineField(page, "Цена, ₽", "150");
  await lineSaved;

  await expect(page.getByText("226 800 ₽").first()).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();

  // 5. The owner downloads a real PDF, and a free document carries the line.
  const freePdf = await page.request.get(estimateUrl + "/pdf");

  expect(freePdf.status()).toBe(200);
  expect(freePdf.headers()["content-type"]).toContain("application/pdf");

  const freeBody = await freePdf.body();

  expect(freeBody.subarray(0, 5).toString()).toBe("%PDF-");
  expect(await pdfText(freeBody)).toContain(SERVICE_LINE);

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Скачать PDF" }).click();
  expect((await download).suggestedFilename()).toBe(
    "Смета-" + new Date().toISOString().slice(0, 10) + ".pdf",
  );

  // 6. The customer opens the link without the owner's cookies.
  await page.getByRole("button", { name: "Создать ссылку" }).click();
  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });
  await expect(shareInput).toBeVisible();

  const sharePath = new URL(await shareInput.inputValue()).pathname;
  const guest = await browser.newContext();

  await guest.setExtraHTTPHeaders({
    "x-forwarded-for": "198.51.100." + Math.floor(Math.random() * 200 + 1),
  });

  const guestPage = await guest.newPage();

  await guestPage.setViewportSize({ width: 375, height: 812 });

  const shared = await guestPage.goto(sharePath);

  expect(shared?.status()).toBe(200);
  await expect(
    guestPage.getByRole("heading", { name: "Ремонт квартиры" }),
  ).toBeVisible();
  await expect(guestPage.getByText("Иван Петров")).toBeVisible();
  await expect(guestPage.getByText("Бригада Ивана").first()).toBeVisible();
  await expect(guestPage.getByText("226 800 ₽").first()).toBeVisible();
  await expect(
    guestPage.getByText("Цены действительны две недели."),
  ).toBeVisible();
  await expect(
    guestPage.getByRole("link", { name: "Позвонить" }),
  ).toHaveAttribute("href", "tel:+79001112233");
  await expect(guestPage.getByText(SERVICE_LINE)).toBeVisible();

  const overflow = await guestPage.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);

  // 7. Revocation asks for confirmation and then closes the page.
  await page.getByRole("button", { name: "Отозвать", exact: true }).click();

  const revokeDialog = page.getByRole("dialog");

  await expect(revokeDialog).toBeVisible();
  await revokeDialog.getByRole("button", { name: "Отозвать ссылку" }).click();
  await expect(page.getByText("Ссылка не создана")).toBeVisible();

  const revoked = await guestPage.goto(sharePath);

  expect(revoked?.status()).toBe(404);
  expect(await guestPage.textContent("body")).not.toContain("Ремонт квартиры");

  await guest.close();

  // 8. The free plan stops at three; the server, not the button, refuses.
  for (let index = 0; index < 2; index += 1) {
    await page.goto("/estimates");
    await page.getByRole("button", { name: "Создать смету" }).click();
    await expect(page).toHaveURL(ESTIMATE_URL);
  }

  await page.goto("/estimates");
  expect(await estimateHrefs(page)).toHaveLength(3);

  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page.getByText("Достигнут лимит бесплатных смет")).toBeVisible();
  await expect(page).toHaveURL(/\/estimates(?:\?index)?$/);
  expect(await estimateHrefs(page)).toHaveLength(3);

  // 9. A paid subscription clears the line from the page and from the PDF.
  seedSubscription(email);

  await page.goto(estimateUrl);
  // A click before hydration is a no-op: creating the link is client state.
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Создать ссылку" }).click();

  const proShareInput = page.getByLabel("Ссылка для заказчика", {
    exact: true,
  });

  await expect(proShareInput).toBeVisible();

  const proSharePath = new URL(await proShareInput.inputValue()).pathname;
  const proGuest = await browser.newContext();

  await proGuest.setExtraHTTPHeaders({
    "x-forwarded-for": "203.0.113." + Math.floor(Math.random() * 200 + 1),
  });

  const proPage = await proGuest.newPage();

  await proPage.setViewportSize({ width: 360, height: 800 });

  const proShared = await proPage.goto(proSharePath);

  expect(proShared?.status()).toBe(200);
  await expect(proPage.getByText(SERVICE_LINE)).toHaveCount(0);
  await expect(proPage.getByText("Бригада Ивана").first()).toBeVisible();

  const proPdf = await page.request.get(estimateUrl + "/pdf");

  expect(proPdf.status()).toBe(200);
  expect(proPdf.headers()["content-type"]).toContain("application/pdf");

  const proBody = await proPdf.body();

  expect(proBody.subarray(0, 5).toString()).toBe("%PDF-");
  expect(await pdfText(proBody)).not.toContain(SERVICE_LINE);
  expect(Buffer.compare(freeBody, proBody)).not.toBe(0);

  const proOverflow = await proPage.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(proOverflow).toBeLessThanOrEqual(1);

  await proGuest.close();
});

/**
 * The same screens a phone user meets: every route is checked at the three
 * widths from the ticket, the controls stay inside the viewport, the numeric
 * fields keep the decimal keyboard, and the destructive dialog is reachable
 * and closable from the keyboard.
 */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);
}

test("the core screens fit 360, 768 and 1280 and keep keyboard and touch affordances", async ({
  page,
}) => {
  // Twenty-one page visits plus the control audit: longer than the default
  // single-flow test, and still a single pass with no retries.
  test.slow();

  await signUp(page);

  await page.goto("/estimates");
  await page.getByRole("button", { name: "Создать смету" }).click();
  await expect(page).toHaveURL(ESTIMATE_URL);

  const estimateUrl = page.url();
  const longSection =
    "Черновые работы в большой квартире с длинным названием раздела";
  const longItem =
    "Поклейка обоев с выравниванием стен и подготовкой поверхности под покраску";

  await page
    .getByLabel("Название нового раздела", { exact: true })
    .fill(longSection);
  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();
  await fillInlineField(page, "Название", longItem);
  await fillInlineField(page, "Количество", "12,5");

  const itemSaved = page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );

  await fillInlineField(page, "Цена, ₽", "1000");
  await itemSaved;
  await expect(page.getByText("12 500 ₽").first()).toBeVisible();

  await page.getByRole("button", { name: "Создать ссылку" }).click();
  const shareInput = page.getByLabel("Ссылка для заказчика", { exact: true });

  await expect(shareInput).toBeVisible();

  const sharePath = new URL(await shareInput.inputValue()).pathname;
  const routes = [
    "/",
    "/estimates",
    "/estimates/new",
    estimateUrl,
    "/profile",
    "/billing",
    sharePath,
  ];

  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });

    for (const route of routes) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectNoHorizontalOverflow(page);

      // Headings describe the page; a reader should never fall from h1 to h3.
      const levels = await page
        .locator("h1, h2, h3, h4, h5, h6")
        .evaluateAll((headings) =>
          headings
            .filter((heading) => heading.getBoundingClientRect().height > 0)
            .map((heading) => Number(heading.tagName.slice(1))),
        );

      expect(levels[0]).toBe(1);

      for (let index = 1; index < levels.length; index += 1) {
        expect(levels[index] - levels[index - 1]).toBeLessThanOrEqual(1);
      }
    }
  }

  // The phone width also has to keep every control inside the screen and
  // every action at the 44 px minimum.
  await page.setViewportSize({ width: 360, height: 900 });

  for (const route of [estimateUrl, "/profile", "/billing", sharePath]) {
    await page.goto(route);

    const controls = await page
      .locator("button, a.mantine-Button-root, .mantine-ActionIcon-root")
      .evaluateAll((elements) =>
        elements
          .filter((element) => {
            const rect = element.getBoundingClientRect();

            return rect.width > 0 && rect.height > 0;
          })
          .map((element) => {
            const rect = element.getBoundingClientRect();

            return {
              label:
                element.getAttribute("aria-label") ||
                element.textContent?.trim() ||
                element.tagName,
              left: rect.left,
              right: rect.right,
              height: rect.height,
            };
          }),
      );

    for (const control of controls) {
      expect(control.label).not.toBe("");
      expect(control.height).toBeGreaterThanOrEqual(44);
      expect(control.left).toBeGreaterThanOrEqual(-1);
      expect(control.right).toBeLessThanOrEqual(361);
    }

    const unlabelled = await page
      .locator("input:not([type=hidden]), textarea, select")
      .evaluateAll((elements) =>
        elements
          .filter((element) => {
            const rect = element.getBoundingClientRect();

            return rect.width > 0 && rect.height > 0;
          })
          .filter((element) => {
            const input = element as
              | HTMLInputElement
              | HTMLTextAreaElement
              | HTMLSelectElement;
            const labelled = input.labels !== null && input.labels.length > 0;

            return (
              !labelled &&
              !element.getAttribute("aria-label") &&
              !element.getAttribute("aria-labelledby")
            );
          })
          .map((element) => element.getAttribute("name") ?? element.tagName),
      );

    expect(unlabelled).toEqual([]);
  }

  await page.goto(estimateUrl);

  // The decimal keyboard lives on the input that replaces the preview while
  // the field is being edited.
  await inlineField(page, "Количество").click();
  const quantity = page.getByLabel("Количество", { exact: true });

  await expect(quantity).toHaveAttribute("inputmode", "decimal");
  await page.keyboard.press("Escape");

  await inlineField(page, "Цена, ₽").click();
  await expect(page.getByLabel("Цена, ₽", { exact: true })).toHaveAttribute(
    "inputmode",
    "decimal",
  );
  await page.keyboard.press("Escape");

  await expect(inlineField(page, "Раздел")).toHaveText(longSection);
  await expect(inlineField(page, "Название")).toHaveText(longItem);

  const quantityHeight = await inlineField(page, "Количество").evaluate(
    (element) => element.getBoundingClientRect().height,
  );

  expect(quantityHeight).toBeGreaterThanOrEqual(44);

  // The confirmation dialog opens, closes and cancels from the keyboard.
  await page.goto("/estimates");

  const deleteButton = page.getByRole("button", {
    name: "Удалить",
    exact: true,
  });

  await deleteButton.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog");

  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await deleteButton.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Отмена" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("link", { name: "Новая смета" })).toBeVisible();
});
