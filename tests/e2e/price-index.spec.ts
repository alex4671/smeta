import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";

/**
 * The public price index only shows a figure above the threshold, and the
 * aggregate is rebuilt from price items whose owner chose a region. The pairs
 * below use regions no signed-in e2e flow picks, so a parallel suite cannot
 * add observations to them.
 */
test.describe.configure({ mode: "serial" });

type Seed = {
  region: string;
  category: string;
  unit: string;
  /** Rubin kopeck, one per observation. */
  prices: number[];
  owners?: number;
};

function seed(input: Seed): void {
  const db = new Database(E2E_DATABASE_URL);
  const owners = input.owners ?? 3;
  const batch = randomUUID().slice(0, 8);

  try {
    db.prepare("delete from price_index_aggregate").run();
    db.prepare("delete from price_index_state").run();

    for (let index = 0; index < input.prices.length; index += 1) {
      const owner = batch + "-owner-" + (index % owners);
      const userId = "e2e-price-index-" + owner;

      db.prepare(
        "insert or ignore into user (id, name, email, email_verified) values (?, ?, ?, 0)",
      ).run(userId, "Index Owner", userId + "@example.com");

      db.prepare(
        "insert or ignore into contractor_profile (id, user_id, display_name, region) values (?, ?, ?, ?)",
      ).run("profile-" + userId, userId, "Бригада", input.region);

      db.prepare(
        "insert into price_item (id, user_id, kind, name, normalized_name, unit, price_minor, cost_minor, category) values (?, ?, 'work', ?, ?, ?, ?, 0, ?)",
      ).run(
        "e2e-price-index-item-" + batch + "-" + index,
        userId,
        "Работа " + index,
        "работа " + index,
        input.unit,
        input.prices[index],
        input.category,
      );
    }
  } finally {
    db.close();
  }
}

/**
 * One request rebuilds when the aggregate is empty; the assertion on the
 * rendered page is what proves the rebuild wrote only publishable figures.
 */

test("renders a category page above the threshold and excludes it from noindex", async ({
  page,
}) => {
  seed({
    region: "magadanskaya-oblast",
    category: "Плитка",
    unit: "м²",
    prices: [
      100_000, 110_000, 120_000, 130_000, 140_000, 150_000, 160_000, 170_000,
      180_000, 190_000,
    ],
  });

  const response = await page.goto("/ceny/magadanskaya-oblast/plitka");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: /Плитка.*Магаданская область/,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("медиана 1 450 ₽", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("10 наблюдений", { exact: true })).toBeVisible();
  await expect(page.getByText(/половина цен: 1 200 ₽/)).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "index, follow",
  );

  // The same figure is reachable from the region page and the hub.
  await page.goto("/ceny/magadanskaya-oblast");
  await expect(
    page.getByRole("link", { name: "Плитка", exact: true }),
  ).toBeVisible();

  await page.goto("/ceny");
  await expect(
    page.getByRole("link", { name: "Магаданская область", exact: true }),
  ).toBeVisible();
});

test("shows «мало данных» and noindex below the threshold", async ({
  page,
}) => {
  seed({
    region: "chukotskiy-avtonomnyy-okrug",
    category: "Плитка",
    unit: "м²",
    prices: [100_000, 120_000, 140_000, 160_000],
  });

  const response = await page.goto("/ceny/chukotskiy-avtonomnyy-okrug/plitka");

  expect(response?.status()).toBe(200);
  await expect(page.getByText("Мало данных", { exact: true })).toBeVisible();
  await expect(page.getByText(/медиана\s+\d/)).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex, follow",
  );

  // No thin region is advertised on the hub.
  await page.goto("/ceny");
  await expect(
    page.getByRole("link", { name: "Чукотский автономный округ", exact: true }),
  ).toHaveCount(0);
});

test("the category page fits a 360 px phone", async ({ page }) => {
  seed({
    region: "magadanskaya-oblast",
    category: "Плитка",
    unit: "м²",
    prices: [
      100_000, 110_000, 120_000, 130_000, 140_000, 150_000, 160_000, 170_000,
      180_000, 190_000,
    ],
  });

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/ceny/magadanskaya-oblast/plitka");

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);
  await expect(
    page.getByText("медиана 1 450 ₽", { exact: true }),
  ).toBeVisible();
});
