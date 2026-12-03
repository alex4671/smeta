process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { duplicateNameGroups } from "../../app/lib/clients/clients";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ClientsSchema = typeof import("../../app/lib/db/clients-schema");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let clientsSchema: ClientsSchema;

/** The statements the migration uses to turn old text into cards. */
function backfillStatements(): string[] {
  const sql = readFileSync("./drizzle/0016_clients-objects.sql", "utf8");

  return sql
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(
      (statement) =>
        statement.includes("INSERT INTO `client`") ||
        statement.includes("INSERT INTO `object`") ||
        statement.includes("UPDATE `estimate`"),
    );
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedLegacyEstimate(options: {
  userId: string;
  title: string;
  clientName?: string | null;
  clientPhone?: string | null;
  objectName?: string | null;
  address?: string | null;
}): Promise<string> {
  const id = randomUUID();
  const now = new Date(Date.UTC(2026, 0, 1));

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId,
    title: options.title,
    clientName: options.clientName ?? null,
    clientPhone: options.clientPhone ?? null,
    objectName: options.objectName ?? null,
    address: options.address ?? null,
    createdAt: now,
    updatedAt: now,
  });

  return id;
}

async function runBackfill() {
  for (const statement of backfillStatements()) {
    try {
      db.$client.exec(statement);
    } catch (error) {
      throw new Error("Backfill failed: " + statement.slice(0, 80), {
        cause: error,
      });
    }
  }
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  clientsSchema = await import("../../app/lib/db/clients-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(clientsSchema.siteObject);
  await db.delete(clientsSchema.client);
  await db.delete(authSchema.user);
  await seedUser("user-a");
});

describe("legacy estimate backfill", () => {
  it("creates one client and one object from the text without losing details", async () => {
    const estimateId = await seedLegacyEstimate({
      userId: "user-a",
      title: "Ремонт кухни",
      clientName: "  Иван Петров ",
      clientPhone: " +7 900 000-00-00 ",
      objectName: " Квартира на Ленина ",
      address: " ул. Ленина, 1 ",
    });

    await runBackfill();

    const clients = await db.select().from(clientsSchema.client);
    const objects = await db.select().from(clientsSchema.siteObject);
    const [estimate] = await db.select().from(estimatesSchema.estimate);

    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatchObject({
      id: "client-legacy-" + estimateId,
      userId: "user-a",
      name: "Иван Петров",
      phone: "+7 900 000-00-00",
    });
    expect(objects).toHaveLength(1);
    expect(objects[0]).toMatchObject({
      id: "object-legacy-" + estimateId,
      userId: "user-a",
      name: "Квартира на Ленина",
      address: "ул. Ленина, 1",
      clientId: "client-legacy-" + estimateId,
    });
    expect(estimate).toMatchObject({
      id: estimateId,
      clientId: "client-legacy-" + estimateId,
      objectId: "object-legacy-" + estimateId,
      // The document text stays: it is the snapshot the PDF renders.
      clientName: "  Иван Петров ",
      address: " ул. Ленина, 1 ",
    });
  });

  it("never merges two estimates with the same client name", async () => {
    const first = await seedLegacyEstimate({
      userId: "user-a",
      title: "Первая",
      clientName: "Иван Петров",
      clientPhone: "+7 900 000-00-01",
    });
    const second = await seedLegacyEstimate({
      userId: "user-a",
      title: "Вторая",
      clientName: " иван  петров ",
      clientPhone: "+7 900 000-00-02",
    });

    await runBackfill();

    const clients = await db.select().from(clientsSchema.client);

    expect(clients).toHaveLength(2);
    // oxlint-disable-next-line unicorn/no-array-sort
    expect(clients.map((row) => row.phone).sort()).toEqual([
      "+7 900 000-00-01",
      "+7 900 000-00-02",
    ]);
    // oxlint-disable-next-line unicorn/no-array-sort
    expect(clients.map((row) => row.id).sort()).toEqual(
      // oxlint-disable-next-line unicorn/no-array-sort
      ["client-legacy-" + first, "client-legacy-" + second].sort(),
    );
    expect(duplicateNameGroups(clients)).toHaveLength(1);
  });

  it("leaves an estimate without text unlinked", async () => {
    const estimateId = await seedLegacyEstimate({
      userId: "user-a",
      title: "Пустая",
    });

    await runBackfill();

    expect(await db.select().from(clientsSchema.client)).toEqual([]);
    expect(await db.select().from(clientsSchema.siteObject)).toEqual([]);
    expect((await db.select().from(estimatesSchema.estimate))[0]).toMatchObject(
      { id: estimateId, clientId: null, objectId: null },
    );
  });

  it("uses the phone as the name when a legacy client had no name", async () => {
    await seedLegacyEstimate({
      userId: "user-a",
      title: "Только телефон",
      clientName: "   ",
      clientPhone: "+7 900 111-22-33",
    });

    await runBackfill();

    expect(await db.select().from(clientsSchema.client)).toMatchObject([
      { name: "+7 900 111-22-33", phone: "+7 900 111-22-33" },
    ]);
  });
});
