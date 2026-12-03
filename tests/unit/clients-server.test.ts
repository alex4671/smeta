process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ClientsSchema = typeof import("../../app/lib/db/clients-schema");
type Clients = typeof import("../../app/lib/clients/clients.server");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let clientsSchema: ClientsSchema;
let clients: Clients;
let estimates: Estimates;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createClient(
  userId = "user-a",
  name = "Иван Петров",
): Promise<string> {
  const result = await clients.createClient(userId, {
    name,
    phone: "+7 900 000-00-00",
    note: "",
    nextAction: "",
  });

  return result.id;
}

async function createEstimate(options: {
  userId?: string;
  title?: string;
  status?: string;
  totalMinor?: number;
  clientId?: string | null;
  objectId?: string | null;
  clientName?: string | null;
  objectName?: string | null;
  createdAt?: Date;
}): Promise<string> {
  const id = randomUUID();
  const createdAt = options.createdAt ?? new Date();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId ?? "user-a",
    title: options.title ?? "Смета",
    status: options.status ?? "draft",
    clientId: options.clientId ?? null,
    objectId: options.objectId ?? null,
    clientName: options.clientName ?? null,
    objectName: options.objectName ?? null,
    createdAt,
    updatedAt: createdAt,
  });

  if (options.totalMinor !== undefined) {
    const sectionId = randomUUID();

    await db.insert(estimatesSchema.estimateSection).values({
      id: sectionId,
      estimateId: id,
      title: "Работы",
      position: 0,
    });
    await db.insert(estimatesSchema.estimateItem).values({
      id: randomUUID(),
      sectionId,
      name: "Работа",
      unit: "шт.",
      quantityMilli: 1_000,
      unitPriceMinor: options.totalMinor,
      position: 0,
    });
  }

  return id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  clientsSchema = await import("../../app/lib/db/clients-schema");
  clients = await import("../../app/lib/clients/clients.server");
  estimates = await import("../../app/lib/estimates/estimates.server");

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
  await seedUser("user-b");
});

describe("client cards", () => {
  it("creates a client and warns about a duplicate without merging", async () => {
    const first = await clients.createClient("user-a", {
      name: "Иван Петров",
      phone: "+7 900 000-00-00",
      note: "Звонить после 18:00",
      nextAction: "Позвонить в пятницу",
    });
    const second = await clients.createClient("user-a", {
      name: " иван  петров ",
      phone: "+7 900 000-00-01",
      note: "",
      nextAction: "",
    });

    expect(first).toMatchObject({ duplicate: false });
    expect(second).toMatchObject({ duplicate: true });
    expect(second.id).not.toBe(first.id);

    const list = await clients.listClients("user-a");

    expect(list).toHaveLength(2);
    // oxlint-disable-next-line unicorn/no-array-sort
    expect(list.map((row) => row.phone).sort()).toEqual([
      "+7 900 000-00-00",
      "+7 900 000-00-01",
    ]);
  });

  it("lists only its owner and searches Cyrillic without case", async () => {
    await clients.createClient("user-a", {
      name: "Иван Петров",
      phone: null,
      note: "",
      nextAction: "",
    });
    await clients.createClient("user-a", {
      name: "Мария Иванова",
      phone: null,
      note: "",
      nextAction: "",
    });
    await clients.createClient("user-b", {
      name: "Иван Чужой",
      phone: null,
      note: "",
      nextAction: "",
    });

    expect(
      (await clients.listClients("user-a")).map((row) => row.name),
    ).toEqual(["Иван Петров", "Мария Иванова"]);
    expect(
      (await clients.listClients("user-a", "петров")).map((row) => row.name),
    ).toEqual(["Иван Петров"]);
    expect(await clients.listClients("user-a", "чужой")).toEqual([]);
  });

  it("shows the history, open estimates and the interim debt on the card", async () => {
    const clientId = await createClient();

    await createEstimate({
      title: "Отправлена",
      status: "sent",
      totalMinor: 100_000,
      clientId,
      createdAt: new Date(Date.UTC(2026, 0, 1)),
    });
    await createEstimate({
      title: "Согласована",
      status: "approved",
      totalMinor: 250_000,
      clientId,
    });
    await createEstimate({
      title: "Черновик",
      status: "draft",
      totalMinor: 400_000,
      clientId,
    });
    await createEstimate({
      title: "Завершена",
      status: "completed",
      totalMinor: 800_000,
      clientId,
    });
    await createEstimate({
      title: "Архив",
      status: "archived",
      totalMinor: 1_600_000,
      clientId,
    });

    const card = await clients.getClientCard("user-a", clientId);

    expect(card).toMatchObject({
      id: clientId,
      name: "Иван Петров",
      estimateCount: 5,
      openCount: 2,
      debtMinor: 350_000,
    });
    // oxlint-disable-next-line unicorn/no-array-sort
    expect(card?.estimates.map((row) => row.status).sort()).toEqual([
      "approved",
      "archived",
      "completed",
      "draft",
      "sent",
    ]);
    expect(
      // oxlint-disable-next-line unicorn/no-array-sort
      card?.estimates.map((row) => row.totalMinor).sort((a, b) => a - b),
    ).toEqual([100_000, 250_000, 400_000, 800_000, 1_600_000]);
  });

  it("answers another user's or an unknown client with null", async () => {
    const clientId = await createClient("user-b");

    expect(await clients.getClientCard("user-a", clientId)).toBeNull();
    expect(await clients.getClientCard("user-a", "missing")).toBeNull();
    expect(
      await clients.updateClient("user-a", clientId, {
        name: "Чужой",
        phone: null,
        note: "",
        nextAction: "",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(
      await clients.updateClient("user-a", "missing", {
        name: "Нет",
        phone: null,
        note: "",
        nextAction: "",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  it("lists clients with the same name as suspects, not as duplicates to merge", async () => {
    const first = await createClient("user-a", "Иван Петров");
    const second = await createClient("user-a", " иван петров ");

    const card = await clients.getClientCard("user-a", first);

    expect(card?.similar.map((row) => row.id)).toEqual([second]);
  });

  it("updates an owned card and keeps the duplicate warning on save", async () => {
    const first = await createClient("user-a", "Иван Петров");
    await createClient("user-a", "Мария");

    expect(
      await clients.updateClient("user-a", first, {
        name: "Мария",
        phone: "+7 900 111-22-33",
        note: "Новая заметка",
        nextAction: "Позвонить",
      }),
    ).toEqual({ ok: true, duplicate: true });

    expect(await clients.getClientCard("user-a", first)).toMatchObject({
      name: "Мария",
      phone: "+7 900 111-22-33",
      note: "Новая заметка",
      nextAction: "Позвонить",
    });
  });
});

describe("estimate links", () => {
  it("links a client and snapshots its name and phone", async () => {
    const clientId = await createClient();
    const estimateId = await createEstimate({
      title: "Ремонт",
      clientName: "Старое имя",
    });

    expect(
      await clients.linkEstimateClient("user-a", estimateId, clientId),
    ).toBe(true);

    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({
      clientId,
      clientName: "Иван Петров",
      clientPhone: "+7 900 000-00-00",
    });
  });

  it("does not rewrite an issued snapshot when the card is renamed", async () => {
    const clientId = await createClient();
    const estimateId = await createEstimate({ title: "Ремонт" });

    await clients.linkEstimateClient("user-a", estimateId, clientId);
    await clients.updateClient("user-a", clientId, {
      name: "Пётр Сидоров",
      phone: "+7 900 999-99-99",
      note: "",
      nextAction: "",
    });

    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({
      clientId,
      clientName: "Иван Петров",
      clientPhone: "+7 900 000-00-00",
    });
  });

  it("copies the snapshot only when the meta form changes the link", async () => {
    const clientId = await createClient();
    const estimateId = await createEstimate({ title: "Ремонт" });

    await estimates.updateEstimateMeta("user-a", estimateId, {
      title: "Ремонт",
      number: null,
      documentDate: null,
      validUntil: null,
      clientId,
      objectId: null,
      clientName: "Ручное имя",
      clientPhone: null,
      objectName: null,
      address: null,
      note: null,
    });

    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ clientId, clientName: "Иван Петров" });

    await estimates.updateEstimateMeta("user-a", estimateId, {
      title: "Ремонт",
      number: null,
      documentDate: null,
      validUntil: null,
      clientId,
      objectId: null,
      clientName: "Ручное имя",
      clientPhone: null,
      objectName: null,
      address: null,
      note: null,
    });

    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ clientId, clientName: "Ручное имя" });
  });

  it("refuses a foreign estimate or a foreign client link", async () => {
    const foreignClient = await createClient("user-b", "Чужой клиент");
    const estimateId = await createEstimate({ title: "Своя" });

    expect(
      await clients.linkEstimateClient("user-a", estimateId, foreignClient),
    ).toBe(false);
    expect(
      await clients.linkEstimateClient("user-b", estimateId, foreignClient),
    ).toBe(false);
    expect(
      await estimates.updateEstimateMeta("user-a", estimateId, {
        title: "Своя",
        number: null,
        documentDate: null,
        validUntil: null,
        clientId: foreignClient,
        objectId: null,
        clientName: null,
        clientPhone: null,
        objectName: null,
        address: null,
        note: null,
      }),
    ).toBe(false);
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ clientId: null });
  });

  it("creates a client from the editor and links it in one step", async () => {
    const estimateId = await createEstimate({ title: "Смета" });

    const created = await clients.createClientForEstimate(
      "user-a",
      estimateId,
      {
        name: "Новый клиент",
        phone: "+7 900 123-45-67",
        note: "",
        nextAction: "",
      },
    );

    expect(created).toMatchObject({ ok: true, duplicate: false });
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({
      clientId: created.ok ? created.id : null,
      clientName: "Новый клиент",
      clientPhone: "+7 900 123-45-67",
    });
    expect(
      await clients.createClientForEstimate("user-a", "missing", {
        name: "Никто",
        phone: null,
        note: "",
        nextAction: "",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("object cards", () => {
  it("creates an object for an owned client and shows related estimates", async () => {
    const clientId = await createClient();
    const created = await clients.createObject("user-a", {
      name: "Квартира на Ленина",
      address: "ул. Ленина, 1",
      clientId,
      note: "Второй подъезд",
    });

    expect(created).toMatchObject({ ok: true });

    const objectId = created.ok ? created.id : "";
    const estimateId = await createEstimate({
      title: "Ремонт кухни",
      status: "sent",
      totalMinor: 120_000,
      clientId,
      objectId,
    });

    expect(
      await clients.linkEstimateObject("user-a", estimateId, objectId),
    ).toBe(true);

    const card = await clients.getObjectCard("user-a", objectId);

    expect(card).toMatchObject({
      id: objectId,
      name: "Квартира на Ленина",
      address: "ул. Ленина, 1",
      client: { id: clientId, name: "Иван Петров" },
      estimateCount: 1,
      debtMinor: 120_000,
    });
    expect(card?.estimates.map((row) => row.id)).toEqual([estimateId]);
  });

  it("refuses another user's client on create and another user's card", async () => {
    const foreignClient = await createClient("user-b");

    expect(
      await clients.createObject("user-a", {
        name: "Чужой объект",
        address: null,
        clientId: foreignClient,
        note: "",
      }),
    ).toEqual({ ok: false, reason: "not_found" });

    const own = await clients.createObject("user-a", {
      name: "Свой объект",
      address: null,
      clientId: null,
      note: "",
    });

    expect(own.ok).toBe(true);
    expect(
      await clients.getObjectCard("user-b", own.ok ? own.id : ""),
    ).toBeNull();
  });

  it("lists objects with their client and searches by address", async () => {
    const clientId = await createClient();
    const first = await clients.createObject("user-a", {
      name: "Квартира",
      address: "ул. Ленина, 1",
      clientId,
      note: "",
    });
    await clients.createObject("user-a", {
      name: "Офис",
      address: "ул. Мира, 5",
      clientId: null,
      note: "",
    });
    await clients.createObject("user-b", {
      name: "Чужой",
      address: "ул. Ленина, 9",
      clientId: null,
      note: "",
    });

    const list = await clients.listObjects("user-a");

    expect(list.map((row) => row.name)).toEqual(["Квартира", "Офис"]);
    expect(list[0]).toMatchObject({
      id: first.ok ? first.id : "",
      clientId,
      clientName: "Иван Петров",
    });
    expect(
      (await clients.listObjects("user-a", "мира")).map((row) => row.name),
    ).toEqual(["Офис"]);
  });
});
