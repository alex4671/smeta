import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";

import { seedSubscription } from "./billing-helpers";
import { E2E_DATABASE_URL } from "./env";

const PASSWORD = "password123";

function csv(lines: string[]): Buffer {
  return Buffer.from(lines.join("\n"), "utf8");
}

/**
 * The account's catalogue and one published regional cell. The free summary
 * was created before sign-up, so the full report is the first moment the
 * catalogue can be applied; this is the same data the price-list UI writes.
 */
function seedCatalogue(userId: string): void {
  const db = new Database(E2E_DATABASE_URL);
  const now = Date.now();
  const items = [
    ["Укладка плитки", "work", "м²", 150_000, "Плитка"],
    ["Шпаклёвка стен", "work", "м²", 30_000, "Отделка"],
    ["Покраска стен", "work", "м²", 25_000, "Отделка"],
    ["Керамогранит", "material", "м²", 90_000, "Плитка"],
  ] as const;

  try {
    for (const [name, kind, unit, priceMinor, category] of items) {
      db.prepare(
        "insert into price_item (id, user_id, kind, name, normalized_name, unit, price_minor, cost_minor, category, favorite) values (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
      ).run(
        randomUUID(),
        userId,
        kind,
        name,
        name.toLocaleLowerCase("ru-RU").replace(/ё/g, "е"),
        unit,
        priceMinor,
        Math.round(priceMinor / 2),
        category,
      );
    }

    db.prepare(
      "insert into price_index_aggregate (id, region, category_slug, category_label, unit, unit_key, sample_count, owner_count, median_minor, p25_minor, p75_minor, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      randomUUID(),
      "moskva",
      "plitka",
      "Плитка",
      "м²",
      "м2",
      12,
      4,
      150_000,
      120_000,
      180_000,
      now,
    );
  } finally {
    db.close();
  }
}

const ESTIMATE = [
  "Наименование работ;Ед. изм.;Количество;Цена;Сумма",
  "Шпаклёвка стен;м²;60;500;30000",
  "шпаклевка стен;м2;10;500;6000",
  "Укладка плитки;м²;12;3000;36000",
  "Керамогранит;м²;12;900;10800",
  "Покраска стен;м²;60;250;15000",
  "Итого: 90000",
];

test("checks an uploaded estimate, shows the free summary and gates the full report", async ({
  page,
}) => {
  test.setTimeout(120_000);

  await page.context().setExtraHTTPHeaders({
    "x-forwarded-for": `198.51.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`,
  });

  // The lead magnet works without an account and without a model call.
  await page.goto("/audit");
  await expect(
    page.getByRole("heading", { name: "Проверить смету" }),
  ).toBeVisible();
  await expect(
    page.getByText("PDF и фото пока не распознаются").first(),
  ).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles({
    name: "smeta-podryadchika.csv",
    mimeType: "text/csv",
    buffer: csv(ESTIMATE),
  });
  await page.locator('select[name="region"]').last().selectOption("moskva");
  await page.getByTestId("audit-file-submit").click();

  await expect(page).toHaveURL(/\/audit\/[A-Za-z0-9_-]{20,}$/);
  await expect(page.getByTestId("audit-summary")).toContainText(
    "Бесплатная сводка",
  );
  await expect(page.getByTestId("audit-fact-count")).not.toHaveText("0");
  await expect(page.getByTestId("audit-top-facts")).toContainText(
    "Дублирующаяся позиция",
  );
  await expect(page.getByTestId("audit-top-facts")).toContainText(
    "не сходится",
  );
  await expect(page.getByTestId("audit-signup")).toBeVisible();

  // The CTA keeps the audit after registration.
  await page.getByTestId("audit-signup").click();
  await expect(page).toHaveURL(/\/signup\?next=/);

  const email = `audit-${Date.now()}@example.com`;

  await page.getByLabel("Имя").fill("Ada Lovelace");
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  // The free plan keeps the summary but the full report is gated.
  await expect(page).toHaveURL(/\/audit\/[A-Za-z0-9_-]+\/full$/);
  await expect(page.getByTestId("audit-paywall")).toContainText("по подписке");

  // A paid plan unlocks the full report; the fake/local provider is used.
  const { userId } = seedSubscription(email);

  seedCatalogue(userId);
  await page.reload();
  await expect(page.getByTestId("audit-generate")).toBeVisible();
  await page.getByTestId("audit-generate").click();

  await expect(page.getByText("Полный отчёт сформирован")).toBeVisible();
  await expect(page.getByTestId("audit-facts")).toContainText(
    "Дублирующаяся позиция",
  );
  await expect(page.getByTestId("audit-assumptions")).toBeVisible();
  await expect(page.getByTestId("audit-questions")).toBeVisible();

  // The report stays readable at 360 px.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
});
