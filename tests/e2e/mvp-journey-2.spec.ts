import { expect, test, type Page } from "@playwright/test";

import { fillInlineField, inlineField, signUp } from "./helpers";

/**
 * The MVP in one sitting: a new contractor saves their contacts, builds an
 * estimate from a template, corrects a line, downloads the PDF, sends the
 * customer a link, revokes it, meets the free limit, and sees the paid plan
 * remove the service line from both the page and the file.
 */

const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;
export const SERVICE_LINE = "Сделано в Смете";

export function waitForSave(page: Page, estimateUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.url().startsWith(estimateUrl) &&
      response.request().method() === "POST" &&
      response.status() < 500,
  );
}

export async function estimateHrefs(page: Page): Promise<string[]> {
  return page
    .locator('a[href^="/estimates/"]')
    .evaluateAll((links) =>
      links
        .map((link) => link.getAttribute("href") ?? "")
        .filter((href) => /^\/estimates\/[0-9a-f-]{36}$/.test(href)),
    );
}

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
