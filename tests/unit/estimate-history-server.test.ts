process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type History = typeof import("../../app/lib/estimates/history.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let history: History;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedEstimate(
  userId: string,
  createdAt: string,
  lines: readonly { name: string; unit: string; unitPriceMinor: number }[],
) {
  const estimateId = randomUUID();
  const sectionId = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id: estimateId,
    userId,
    title: "Смета",
    createdAt: new Date(createdAt),
  });
  await db.insert(estimatesSchema.estimateSection).values({
    id: sectionId,
    estimateId,
    title: "Работы",
    position: 0,
  });

  for (const [position, line] of lines.entries()) {
    await db.insert(estimatesSchema.estimateItem).values({
      id: randomUUID(),
      sectionId,
      name: line.name,
      unit: line.unit,
      quantityMilli: 1_000,
      unitPriceMinor: line.unitPriceMinor,
      position,
    });
  }
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  history = await import("../../app/lib/estimates/history.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
});

describe("history suggestions of one owner", () => {
  it("reads only the signed-in user's lines", async () => {
    await seedUser("user-a");
    await seedUser("user-b");

    await seedEstimate("user-a", "2026-11-01T10:00:00Z", [
      { name: "Поклейка обоев", unit: "м²", unitPriceMinor: 45_000 },
    ]);
    await seedEstimate("user-b", "2026-11-02T10:00:00Z", [
      { name: "Чужая работа", unit: "шт.", unitPriceMinor: 1_000 },
    ]);

    const suggestions = await history.listHistorySuggestions("user-a");

    expect(suggestions.map((suggestion) => suggestion.name)).toEqual([
      "Поклейка обоев",
    ]);
  });

  it("puts the frequent line first and uses the newest price", async () => {
    await seedUser("user-a");

    await seedEstimate("user-a", "2026-10-01T10:00:00Z", [
      { name: "Поклейка обоев", unit: "м²", unitPriceMinor: 45_000 },
      { name: "Укладка ламината", unit: "м²", unitPriceMinor: 55_000 },
    ]);
    await seedEstimate("user-a", "2026-11-01T10:00:00Z", [
      { name: "поклейка обоев", unit: "м²", unitPriceMinor: 50_000 },
    ]);

    const suggestions = await history.listHistorySuggestions("user-a");

    expect(suggestions).toMatchObject([
      {
        name: "поклейка обоев",
        unit: "м²",
        unitPriceMinor: 50_000,
        count: 2,
      },
      {
        name: "Укладка ламината",
        unit: "м²",
        unitPriceMinor: 55_000,
        count: 1,
      },
    ]);
  });

  it("keeps the requested limit", async () => {
    await seedUser("user-a");
    await seedEstimate("user-a", "2026-10-01T10:00:00Z", [
      { name: "Первая", unit: "шт.", unitPriceMinor: 1_000 },
      { name: "Вторая", unit: "шт.", unitPriceMinor: 1_000 },
      { name: "Третья", unit: "шт.", unitPriceMinor: 1_000 },
    ]);

    expect(await history.listHistorySuggestions("user-a", 2)).toHaveLength(2);
  });

  it("returns nothing for a user without estimates", async () => {
    await seedUser("user-a");

    expect(await history.listHistorySuggestions("user-a")).toEqual([]);
  });
});
