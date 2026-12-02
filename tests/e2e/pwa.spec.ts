import { expect, test, type Page } from "@playwright/test";

import { signUp } from "./helpers";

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

async function waitForControlledWorker(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) {
      throw new Error("Service workers are unavailable.");
    }

    await navigator.serviceWorker.ready;
  });

  if (
    !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
  ) {
    await page.reload();
  }

  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
}

async function draftBlockKeys(
  page: Page,
  estimateId: string,
): Promise<string[]> {
  return page.evaluate(
    (id) =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("smeta-offline", 1);

        request.addEventListener("upgradeneeded", () => {
          const database = request.result;

          if (!database.objectStoreNames.contains("drafts")) {
            database.createObjectStore("drafts", { keyPath: "estimateId" });
          }
        });
        request.addEventListener("error", () =>
          reject(new Error("IndexedDB is unavailable.")),
        );
        request.addEventListener("success", () => {
          const database = request.result;
          const get = database
            .transaction("drafts", "readonly")
            .objectStore("drafts")
            .get(id);

          get.addEventListener("error", () => {
            database.close();
            reject(new Error("Draft read failed."));
          });
          get.addEventListener("success", () => {
            database.close();
            const record = get.result as
              | { blocks?: Record<string, unknown> }
              | undefined;

            resolve(Object.keys(record?.blocks ?? {}));
          });
        });
      }),
    estimateId,
  );
}

function estimateIdFromUrl(url: string): string {
  const id = url.match(/\/estimates\/([0-9a-f-]{36})$/)?.[1];

  if (!id) throw new Error("The estimate id is missing from " + url);

  return id;
}

test("serves an installable manifest and an app-shell worker", async ({
  page,
  request,
}) => {
  const manifestResponse = await request.get("/manifest.json");

  expect(manifestResponse.ok()).toBe(true);

  const manifest = (await manifestResponse.json()) as {
    name: string;
    short_name: string;
    display: string;
    start_url: string;
    icons: { sizes: string; purpose?: string }[];
  };

  expect(manifest.name).toContain("Смета");
  expect(manifest.short_name).toBe("Смета");
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("/");
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192" }),
      expect.objectContaining({ sizes: "512x512" }),
    ]),
  );

  const worker = await request.get("/sw.js");

  expect(worker.ok()).toBe(true);
  expect(await worker.text()).toContain("smeta-pages-");

  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.json",
  );
});

test("keeps an offline edit over a reload and syncs it when the network returns", async ({
  page,
}) => {
  await signUp(page);
  const estimateUrl = await createBlankEstimate(page);
  const estimateId = estimateIdFromUrl(estimateUrl);

  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();
  await expect(page.getByLabel("Название", { exact: true })).toBeVisible();

  await waitForControlledWorker(page);
  // A controlled document load fills the navigation cache with this editor.
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

  await page.context().setOffline(true);

  const title = page.getByLabel("Название сметы", { exact: true });
  await title.fill("Офлайн-ремонт");
  await title.blur();

  await expect.poll(() => draftBlockKeys(page, estimateId)).toContain("meta");

  await page.reload({ waitUntil: "domcontentloaded" });

  await expect(title).toHaveValue("Офлайн-ремонт");
  await expect(page.getByText("Нет сети", { exact: false })).toBeVisible();

  const synced = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().startsWith(estimateUrl) &&
      response.status() === 200,
  );

  await page.context().setOffline(false);
  await synced;

  await page.reload();
  await expect(title).toHaveValue("Офлайн-ремонт");
  await expect(
    page.getByRole("heading", { name: "Офлайн-ремонт" }),
  ).toBeVisible();
});

test("undo restores the previous item value and saves it", async ({ page }) => {
  await signUp(page);
  await createBlankEstimate(page);

  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();

  const name = page.getByLabel("Название", { exact: true });
  await name.fill("Обои");
  await name.blur();

  await expect
    .poll(() => page.getByText("Сохранено", { exact: true }).count())
    .toBeGreaterThan(0);

  await name.fill("Покраска");
  await name.blur();

  await page
    .getByRole("button", { name: /Отменить последнее изменение/ })
    .click();
  await expect(name).toHaveValue("Обои");

  // The undo dispatches an input, so the normal autosave writes it back. Wait
  // until the item form has no pending save at all, not just the first response.
  await page.waitForFunction(() => {
    const form = document.querySelector('form[data-draft-key^="item:"]');

    return Boolean(
      form?.textContent?.includes("Сохранено") &&
      !form.textContent.includes("Сохранение"),
    );
  });

  await page.reload();
  await expect(name).toHaveValue("Обои");
});

test("keeps the total and actions in a sticky phone bar without covering inputs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signUp(page);
  await createBlankEstimate(page);

  await page.getByRole("button", { name: "Добавить раздел" }).click();
  await page.getByRole("button", { name: "Добавить позицию" }).click();

  await page.getByLabel("Название", { exact: true }).fill("Обои");
  await page.getByLabel("Количество", { exact: true }).fill("12,5");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("1000");

  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.status() < 500,
  );
  await page.getByLabel("Цена, ₽", { exact: true }).blur();
  await saved;

  const bar = page.locator(".estimate-sticky-summary");

  await expect(bar).toBeVisible();
  await expect(bar.getByText("Итого")).toBeVisible();
  await expect(bar.getByText("12 500 ₽")).toBeVisible();
  await expect(bar.getByRole("link", { name: "Отправить" })).toBeVisible();
  await expect(bar.getByRole("link", { name: "PDF" })).toBeVisible();

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  const quantity = page.getByLabel("Количество", { exact: true });
  await quantity.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );

  const geometry = await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>(
      'input[name="quantity"]',
    );
    const summary = document.querySelector<HTMLElement>(
      ".estimate-sticky-summary",
    );
    const shell = document.querySelector<HTMLElement>(".estimate-editor-shell");

    if (!input || !summary || !shell) throw new Error("Layout nodes missing.");

    return {
      inputBottom: input.getBoundingClientRect().bottom,
      summaryTop: summary.getBoundingClientRect().top,
      paddingBottom: Number.parseFloat(getComputedStyle(shell).paddingBottom),
      summaryHeight: summary.getBoundingClientRect().height,
    };
  });

  expect(geometry.inputBottom).toBeLessThanOrEqual(geometry.summaryTop + 1);
  expect(geometry.paddingBottom).toBeGreaterThanOrEqual(geometry.summaryHeight);
});
