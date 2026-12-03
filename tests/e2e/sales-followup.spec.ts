import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";

import { E2E_DATABASE_URL } from "./env";
import { signUp, userIdFor } from "./helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

type SeedOptions = {
  title: string;
  status?: "sent" | "viewed" | "approved" | "rejected";
  clientName?: string;
  objectName?: string;
  viewedAgoMs?: number;
};

function seedEstimate(userId: string, options: SeedOptions): string {
  const db = new Database(E2E_DATABASE_URL);
  const estimateId = randomUUID();
  const sectionId = randomUUID();
  const itemId = randomUUID();
  const now = Date.now();
  const viewedAt = now - (options.viewedAgoMs ?? 3 * DAY_MS);

  try {
    db.prepare(
      `insert into estimate
        (id, user_id, title, status, client_name, client_phone, object_name,
         viewed_at, rejected_at, rejection_reason, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      estimateId,
      userId,
      options.title,
      options.status ?? "viewed",
      options.clientName ?? "Иван Петров",
      "+7 900 111-22-33",
      options.objectName ?? "Квартира на Ленина",
      viewedAt,
      options.status === "rejected" ? now : null,
      options.status === "rejected" ? "Дорого" : null,
      now,
      now,
    );
    db.prepare(
      "insert into estimate_section (id, estimate_id, title, position) values (?, ?, ?, 0)",
    ).run(sectionId, estimateId, "Работы");
    db.prepare(
      `insert into estimate_item
        (id, section_id, name, unit, quantity_milli, unit_price_minor, kind,
         cost_price_minor, norm_quantity_milli, waste_basis_points,
         client_visible, position)
       values (?, ?, ?, ?, 1000, 12000000, 'work', 0, 0, 0, 1, 0)`,
    ).run(itemId, sectionId, "Ремонт кухни", "м²");
  } finally {
    db.close();
  }

  return estimateId;
}

function followUpRows(userId: string): Array<Record<string, unknown>> {
  const db = new Database(E2E_DATABASE_URL);

  try {
    return db
      .prepare(
        "select kind, channel, message, source from sales_followup where user_id = ? order by created_at",
      )
      .all(userId) as Array<Record<string, unknown>>;
  } finally {
    db.close();
  }
}

test("prepares a message, lets the owner regenerate it and records the send", async ({
  page,
}) => {
  const email = await signUp(page);
  const userId = userIdFor(email);

  seedEstimate(userId, { title: "Ремонт кухни" });

  await page.goto("/sales");
  await expect(page.getByRole("heading", { name: "Продажи" })).toBeVisible();

  const card = page.getByTestId("follow-up-card");

  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Иван Петров");
  await expect(card).toContainText("120 000 ₽");
  await expect(card.getByLabel("Готовое сообщение")).toHaveValue(
    /Здравствуйте, Иван Петров!/,
  );

  await card.getByRole("button", { name: "Подготовить с ИИ" }).click();
  await expect(
    page.getByText("Подготовили другой текст. Проверьте его перед отправкой."),
  ).toBeVisible();
  await expect(card.getByLabel("Готовое сообщение")).toHaveValue(
    /Здравствуйте, Иван Петров!/,
  );

  await card.getByRole("button", { name: "Отметить отправленным" }).click();
  await expect(page.getByText("Напоминание учтено.")).toBeVisible();
  await expect(card).toHaveCount(0);

  expect(followUpRows(userId)).toMatchObject([
    { kind: "sent", channel: "whatsapp", source: "ai" },
  ]);
});

test("does not offer rejected estimates and stops after a dismissal", async ({
  page,
}) => {
  const email = await signUp(page);
  const userId = userIdFor(email);

  seedEstimate(userId, { title: "Отклонённая смета", status: "rejected" });

  await page.goto("/sales");
  await expect(page.getByTestId("follow-up-card")).toHaveCount(0);
  await expect(page.getByText("Сейчас напоминать не о чем.")).toBeVisible();

  seedEstimate(userId, { title: "Ждёт ответа" });
  await page.reload();

  const card = page.getByTestId("follow-up-card");

  await expect(card).toHaveCount(1);
  await card.getByRole("button", { name: "Не напоминать" }).click();
  await expect(
    page.getByText(
      "Больше не будем предлагать напоминание по этой смете, пока заказчик не откроет её снова.",
    ),
  ).toBeVisible();
  await expect(card).toHaveCount(0);

  expect(followUpRows(userId)).toMatchObject([
    { kind: "dismissed", channel: "none" },
  ]);
});
