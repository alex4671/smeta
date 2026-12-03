import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { PASSWORD, signIn, signOut, signUp, userIdFor } from "./helpers";
import { seedSubscription } from "./billing-helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

type SeededSite = {
  assignedObjectId: string;
  hiddenObjectId: string;
  assignedEstimateId: string;
  hiddenEstimateId: string;
};

function withDatabase<T>(run: (db: Database.Database) => T): T {
  const db = new Database(E2E_DATABASE_URL);

  try {
    return run(db);
  } finally {
    db.close();
  }
}

/** Two objects and one estimate each, with a cost line so margin is real. */
function seedSites(email: string): SeededSite {
  return withDatabase((db) => {
    const userId = userIdFor(email);
    const now = Date.now();
    const assignedObjectId = randomUUID();
    const hiddenObjectId = randomUUID();
    const assignedEstimateId = randomUUID();
    const hiddenEstimateId = randomUUID();

    for (const [id, name] of [
      [assignedObjectId, "Объект А"],
      [hiddenObjectId, "Объект Б"],
    ] as const) {
      db.prepare(
        'insert into "object" (id, user_id, name, address, note, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?)',
      ).run(id, userId, name, "ул. Тестовая, 1", "", now, now);
    }

    for (const [id, title, objectId] of [
      [assignedEstimateId, "Смета А", assignedObjectId],
      [hiddenEstimateId, "Смета Б", hiddenObjectId],
    ] as const) {
      db.prepare(
        "insert into estimate (id, user_id, title, object_id, status, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?)",
      ).run(id, userId, title, objectId, "draft", now, now);

      const sectionId = randomUUID();

      db.prepare(
        "insert into estimate_section (id, estimate_id, title, position) values (?, ?, ?, ?)",
      ).run(sectionId, id, "Работы", 0);
      db.prepare(
        "insert into estimate_item (id, section_id, name, unit, quantity_milli, unit_price_minor, cost_price_minor, position) values (?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        randomUUID(),
        sectionId,
        "Покраска",
        "м²",
        1000,
        100_000,
        60_000,
        0,
      );
    }

    return {
      assignedObjectId,
      hiddenObjectId,
      assignedEstimateId,
      hiddenEstimateId,
    };
  });
}

async function fillSignup(
  page: Page,
  email: string,
  name: string,
): Promise<void> {
  await page.getByLabel("Имя").fill(name);
  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
}

test("owner invites an estimator who sees only assigned objects and no margin", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const ownerEmail = await signUp(page);

  seedSubscription(ownerEmail, {
    planId: "team-monthly",
    amountMinor: 299_000,
    currentPeriodEnd: new Date(Date.now() + 20 * DAY_MS),
  });
  const sites = seedSites(ownerEmail);

  await page.goto("/team");
  await expect(page.getByTestId("team-seats")).toContainText("1 из 5");

  const estimatorEmail = "estimator-" + randomUUID() + "@example.com";

  await page.getByLabel("Электронная почта").fill(estimatorEmail);
  await page.getByLabel("Роль").selectOption("estimator");
  await page.getByRole("button", { name: "Пригласить" }).click();

  const inviteUrl = await page.getByTestId("invite-url").textContent();

  expect(inviteUrl).toMatch(/\/team\/join\/v1\./);
  await expect(page.getByTestId("team-seats")).toContainText("2 из 5");

  await signOut(page);

  await page.goto(inviteUrl!);
  await expect(
    page.getByRole("heading", { name: "Приглашение в команду" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Создать аккаунт" }).click();
  await expect(page).toHaveURL(/\/signup\?next=/);

  await fillSignup(page, estimatorEmail, "Сметчик");
  await expect(page).toHaveURL(/\/team\/join\/v1\./);

  await page.getByRole("button", { name: "Принять приглашение" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("workspace-role")).toHaveText("Сметчик");

  // The owner grants the object after the invitation became a membership.
  await signOut(page);
  await signIn(page, ownerEmail);
  await page.goto("/team");
  await page.getByLabel("Объект А", { exact: true }).check();
  await page.getByRole("button", { name: "Сохранить объекты" }).click();
  await expect(page.getByText("Назначены объекты")).toBeVisible();

  await signOut(page);
  await signIn(page, estimatorEmail);

  await page.goto("/estimates");
  await expect(page.getByText("Смета А")).toBeVisible();
  await expect(page.getByText("Смета Б")).toHaveCount(0);

  await page.goto("/estimates/" + sites.assignedEstimateId);
  await expect(page.getByTestId("estimate-client-total")).toBeVisible();
  await expect(page.getByTestId("estimate-margin")).toHaveCount(0);
  await expect(page.getByTestId("estimate-plan-cost")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Себестоимость, ₽" }),
  ).toHaveCount(0);

  const hidden = await page.goto("/estimates/" + sites.hiddenEstimateId);
  expect(hidden?.status()).toBe(404);

  await page.goto("/objects");
  await expect(page.getByText("Объект А")).toBeVisible();
  await expect(page.getByText("Объект Б")).toHaveCount(0);

  const priceList = await page.goto("/price-list");
  expect(priceList?.status()).toBe(200);

  for (const path of ["/billing", "/team"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});

test("the team page explains the gate below Бригада", async ({ page }) => {
  test.setTimeout(60_000);
  await signUp(page);

  await page.goto("/team");

  await expect(
    page.getByRole("heading", { name: "Команда доступна на «Бригаде»" }),
  ).toBeVisible();
  await expect(page.getByText("Сейчас у вас тариф «Бесплатный»")).toBeVisible();
  await expect(page.getByRole("button", { name: "Пригласить" })).toHaveCount(0);
});

test("a foreman sees an assigned object but not the price list", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const ownerEmail = await signUp(page);

  seedSubscription(ownerEmail, {
    planId: "team-monthly",
    amountMinor: 299_000,
    currentPeriodEnd: new Date(Date.now() + 20 * DAY_MS),
  });
  const sites = seedSites(ownerEmail);
  const foremanEmail = "foreman-" + randomUUID() + "@example.com";

  await page.goto("/team");
  await page.getByLabel("Электронная почта").fill(foremanEmail);
  await page.getByLabel("Роль").selectOption("foreman");
  await page.getByRole("button", { name: "Пригласить" }).click();
  const inviteUrl = await page.getByTestId("invite-url").textContent();

  await signOut(page);

  await page.goto(inviteUrl!);
  await page.getByRole("link", { name: "Создать аккаунт" }).click();
  await fillSignup(page, foremanEmail, "Прораб");
  await expect(page).toHaveURL(/\/team\/join\/v1\./);
  await page.getByRole("button", { name: "Принять приглашение" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("workspace-role")).toHaveText("Прораб");

  await signOut(page);
  await signIn(page, ownerEmail);
  await page.goto("/team");
  await page.getByLabel("Объект Б", { exact: true }).check();
  await page.getByRole("button", { name: "Сохранить объекты" }).click();
  await expect(page.getByText("Назначены объекты")).toBeVisible();

  await signOut(page);
  await signIn(page, foremanEmail);

  const priceList = await page.goto("/price-list");
  expect(priceList?.status()).toBe(404);

  const assigned = await page.goto("/objects/" + sites.hiddenObjectId);
  expect(assigned?.status()).toBe(200);

  const foreign = await page.goto("/objects/" + sites.assignedObjectId);
  expect(foreign?.status()).toBe(404);

  await page.goto("/estimates");
  await expect(page.getByText("Смета Б")).toBeVisible();
  await expect(page.getByText("Смета А")).toHaveCount(0);

  // An existing account can also accept: sign in again with the same address.
  await signOut(page);
  await signIn(page, foremanEmail);
  await page.goto("/estimates");
  await expect(page.getByText("Смета Б")).toBeVisible();
});
