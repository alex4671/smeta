import { expect, test } from "@playwright/test";

import { signUp } from "./helpers";

const PLAN_URL = /\/floor-plans\/[0-9a-f-]{36}$/;
const ESTIMATE_URL = /\/estimates\/[0-9a-f-]{36}$/;

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);

test("uploads a plan reference, enters rooms and creates a draft by room", async ({
  page,
}) => {
  test.setTimeout(120_000);

  await signUp(page);

  await page.goto("/price-list/new");
  await page.getByLabel("Название", { exact: true }).fill("Шпаклёвка стен");
  await page.getByLabel("Единица", { exact: true }).fill("м²");
  await page.getByLabel("Цена, ₽", { exact: true }).fill("300");
  await page.getByRole("button", { name: "Сохранить позицию" }).click();
  await expect(page).toHaveURL(/\/price-list$/);

  await page.goto("/estimates");
  await page.getByRole("link", { name: "Планировка по фото" }).click();
  await expect(page).toHaveURL(/\/floor-plans$/);
  await expect(
    page.getByRole("heading", { name: "Планировка по фото" }),
  ).toBeVisible();
  await expect(
    page.getByText("Распознавание фото и PDF пока недоступно"),
  ).toBeVisible();

  await page.getByLabel("Название объекта").fill("Квартира на Ленина");
  await page.locator('input[name="file"]').setInputFiles({
    name: "plan.png",
    mimeType: "image/png",
    buffer: PNG_BYTES,
  });
  await page
    .getByRole("button", { name: "Загрузить и ввести комнаты" })
    .click();

  await expect(page).toHaveURL(PLAN_URL);
  await expect(page.getByText("plan.png")).toBeVisible();

  // Recognition is not pretended: the button says so and the manual form stays.
  await page.getByRole("button", { name: "Попробовать распознать" }).click();
  await expect(page.getByText(/не читает/)).toBeVisible();
  await expect(page.getByTestId("floor-room-row").first()).toBeVisible();

  await page.getByTestId("floor-room-name-0").fill("Гостиная");
  await page.getByTestId("floor-room-area-0").fill("20");
  await page.getByLabel("Двери").first().fill("1");
  await page.getByLabel("Окна").first().fill("1");

  await page.getByRole("button", { name: "Добавить комнату" }).click();
  await page.getByTestId("floor-room-name-1").fill("Кухня");
  await page.getByTestId("floor-room-area-1").fill("10,5");
  await page.getByLabel("Окна").nth(1).fill("1");

  await page.getByRole("button", { name: "Сохранить комнаты" }).click();
  await expect(page.getByText("Комнаты сохранены: 2.")).toBeVisible();

  const work = page.getByRole("checkbox", { name: /Шпаклёвка стен/ });

  await expect(work).toBeEnabled();
  await work.check();
  await page.getByRole("button", { name: "Создать черновик сметы" }).click();

  await expect(page).toHaveURL(ESTIMATE_URL);
  await expect(page.getByTestId("estimate-status")).toHaveText("Черновик");
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }).first(),
  ).toHaveValue("Гостиная");
  await expect(
    page.getByRole("textbox", { name: "Раздел", exact: true }).nth(1),
  ).toHaveValue("Кухня");
  await expect(page.getByText("9 150 ₽").first()).toBeVisible();

  // A reload keeps the rows: they are real estimate lines, not a preview.
  await page.reload();
  await expect(page.getByText("9 150 ₽").first()).toBeVisible();
});

test("the manual path stays usable at 360 px without a file", async ({
  page,
}) => {
  test.setTimeout(120_000);

  await signUp(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/floor-plans");

  await page.getByRole("button", { name: "Начать без файла" }).click();
  await expect(page).toHaveURL(PLAN_URL);
  await expect(page.getByTestId("floor-room-row")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Сохранить комнаты" }),
  ).toBeVisible();

  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
});
