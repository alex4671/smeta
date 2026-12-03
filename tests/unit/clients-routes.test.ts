process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import {
  action as clientActionModule,
  loader as clientLoaderModule,
} from "../../app/routes/_app.clients.$id";
import {
  action as clientsActionModule,
  loader as clientsLoaderModule,
} from "../../app/routes/_app.clients._index";
import {
  action as objectActionModule,
  loader as objectLoaderModule,
} from "../../app/routes/_app.objects.$id";
import {
  action as objectsActionModule,
  loader as objectsLoaderModule,
} from "../../app/routes/_app.objects._index";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ClientsSchema = typeof import("../../app/lib/db/clients-schema");
type Clients = typeof import("../../app/lib/clients/clients.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let clientsSchema: ClientsSchema;
let clients: Clients;

type RouteHandler = (args: unknown) => Promise<unknown>;

const clientAction = clientActionModule as unknown as RouteHandler;
const clientLoader = clientLoaderModule as unknown as RouteHandler;
const clientsAction = clientsActionModule as unknown as RouteHandler;
const clientsLoader = clientsLoaderModule as unknown as RouteHandler;
const objectAction = objectActionModule as unknown as RouteHandler;
const objectLoader = objectLoaderModule as unknown as RouteHandler;
const objectsAction = objectsActionModule as unknown as RouteHandler;
const objectsLoader = objectsLoaderModule as unknown as RouteHandler;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

async function runLoader(
  handler: RouteHandler,
  url: string,
  params: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  return (await handler({
    request: new Request("http://localhost" + url),
    params,
    context: {},
  })) as Record<string, unknown>;
}

async function runAction(
  handler: RouteHandler,
  url: string,
  fields: Record<string, string>,
  params: Record<string, string> = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    const result = await handler({
      request: new Request("http://localhost" + url, {
        method: "POST",
        body: form(fields),
      }),
      params,
      context: {},
    });

    return { result };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

async function loaderStatus(
  handler: RouteHandler,
  url: string,
  params: Record<string, string> = {},
): Promise<number> {
  try {
    await runLoader(handler, url, params);
    return 200;
  } catch (error) {
    if (error instanceof Response) return error.status;

    throw error;
  }
}

function statusOf(result: unknown): number | undefined {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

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
  return (
    await clients.createClient(userId, {
      name,
      phone: "+7 900 000-00-00",
      note: "",
      nextAction: "",
    })
  ).id;
}

async function createEstimate(options: {
  userId?: string;
  title?: string;
  status?: string;
  totalMinor?: number;
  clientId?: string | null;
  objectId?: string | null;
}): Promise<string> {
  const id = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId ?? "user-a",
    title: options.title ?? "Смета",
    status: options.status ?? "draft",
    clientId: options.clientId ?? null,
    objectId: options.objectId ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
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

describe("clients list route", () => {
  it("shows only the owner's cards and flags similar names", async () => {
    await createClient("user-a", "Иван Петров");
    await createClient("user-a", " иван петров ");
    await createClient("user-a", "Мария");
    await createClient("user-b", "Чужой");

    const loaded = await runLoader(clientsLoader, "/clients");

    expect(loaded.clients).toHaveLength(3);
    expect(loaded.duplicates).toMatchObject([
      { name: "Иван Петров", count: 2 },
    ]);
    expect(
      (await runLoader(clientsLoader, "/clients?q=мария")).clients as unknown[],
    ).toHaveLength(1);
  });

  it("creates a client and returns a duplicate warning", async () => {
    await createClient("user-a", "Иван Петров");

    const first = await runAction(clientsAction, "/clients", {
      intent: "create",
      name: "Мария",
      phone: "+7 900 111-22-33",
    });

    expect(dataOf(first.result).ok).toBe("Клиент создан.");

    const second = await runAction(clientsAction, "/clients", {
      intent: "create",
      name: " иван петров ",
      phone: "",
    });

    expect(statusOf(second.result)).toBe(200);
    expect(dataOf(second.result).warning).toContain("уже есть");
    expect(await clients.listClients("user-a")).toHaveLength(3);
  });

  it("rejects an empty name and an unknown intent", async () => {
    expect(
      statusOf(
        (
          await runAction(clientsAction, "/clients", {
            intent: "create",
            name: "  ",
          })
        ).result,
      ),
    ).toBe(400);
    expect(
      statusOf(
        (await runAction(clientsAction, "/clients", { intent: "nope" })).result,
      ),
    ).toBe(400);
  });
});

describe("client card route", () => {
  it("shows the history, debt and similar cards", async () => {
    const clientId = await createClient();
    await createClient("user-a", " иван петров ");
    await createEstimate({
      title: "Отправлена",
      status: "sent",
      totalMinor: 120_000,
      clientId,
    });
    await createEstimate({
      title: "Черновик",
      status: "draft",
      totalMinor: 40_000,
      clientId,
    });

    const loaded = await runLoader(clientLoader, "/clients/" + clientId, {
      id: clientId,
    });

    expect(loaded.client).toMatchObject({
      id: clientId,
      name: "Иван Петров",
      estimateCount: 2,
      openCount: 1,
      debtLabel: "1 200 ₽",
    });
    expect(loaded.estimates).toHaveLength(2);
    expect(loaded.similar).toHaveLength(1);
  });

  it("answers a foreign or missing card with 404", async () => {
    const foreign = await createClient("user-b");

    expect(
      await loaderStatus(clientLoader, "/clients/" + foreign, { id: foreign }),
    ).toBe(404);
    expect(
      await loaderStatus(clientLoader, "/clients/missing", { id: "missing" }),
    ).toBe(404);
  });

  it("updates the card and answers 404 for a foreign one", async () => {
    const clientId = await createClient();

    expect(
      dataOf(
        (
          await runAction(
            clientAction,
            "/clients/" + clientId,
            {
              intent: "update",
              name: "Пётр",
              phone: "+7 900 111-22-33",
              note: "Заметка",
              nextAction: "Позвонить",
            },
            { id: clientId },
          )
        ).result,
      ).ok,
    ).toBe("Карточка сохранена.");

    expect(await clients.getClientCard("user-a", clientId)).toMatchObject({
      name: "Пётр",
      nextAction: "Позвонить",
    });

    const foreign = await createClient("user-b");

    expect(
      (
        await runAction(
          clientAction,
          "/clients/" + foreign,
          { intent: "update", name: "Чужой" },
          { id: foreign },
        )
      ).thrown?.status,
    ).toBe(404);
  });
});

describe("objects routes", () => {
  it("creates an object for an owned client and lists it", async () => {
    const clientId = await createClient();

    const created = await runAction(objectsAction, "/objects", {
      intent: "create",
      name: "Квартира на Ленина",
      address: "ул. Ленина, 1",
      clientId,
    });

    expect(dataOf(created.result).ok).toBe("Объект создан.");

    const loaded = await runLoader(objectsLoader, "/objects");

    expect(loaded.objects).toMatchObject([
      {
        name: "Квартира на Ленина",
        address: "ул. Ленина, 1",
        clientName: "Иван Петров",
      },
    ]);
  });

  it("answers a foreign client and an invalid form without writing", async () => {
    const foreign = await createClient("user-b");

    expect(
      (
        await runAction(objectsAction, "/objects", {
          intent: "create",
          name: "Чужой",
          clientId: foreign,
        })
      ).thrown?.status,
    ).toBe(404);
    expect(
      statusOf(
        (
          await runAction(objectsAction, "/objects", {
            intent: "create",
            name: " ",
          })
        ).result,
      ),
    ).toBe(400);
    expect(await clients.listObjects("user-a")).toEqual([]);
  });

  it("shows the client and related estimates, and hides a foreign card", async () => {
    const clientId = await createClient();
    const created = await clients.createObject("user-a", {
      name: "Квартира",
      address: "ул. Ленина, 1",
      clientId,
      note: "",
    });
    const objectId = created.ok ? created.id : "";
    await createEstimate({
      title: "Ремонт",
      status: "approved",
      totalMinor: 300_000,
      clientId,
      objectId,
    });

    const loaded = await runLoader(objectLoader, "/objects/" + objectId, {
      id: objectId,
    });

    expect(loaded.object).toMatchObject({
      id: objectId,
      name: "Квартира",
      clientName: "Иван Петров",
      estimateCount: 1,
      debtLabel: "3 000 ₽",
    });
    expect(loaded.client).toMatchObject({ id: clientId });
    expect(loaded.estimates).toHaveLength(1);

    const foreign = await clients.createObject("user-b", {
      name: "Чужой",
      address: null,
      clientId: null,
      note: "",
    });

    expect(
      await loaderStatus(
        objectLoader,
        "/objects/" + (foreign.ok ? foreign.id : ""),
        { id: foreign.ok ? foreign.id : "" },
      ),
    ).toBe(404);
  });

  it("updates an owned object and answers 404 for a foreign one", async () => {
    const created = await clients.createObject("user-a", {
      name: "Квартира",
      address: null,
      clientId: null,
      note: "",
    });
    const objectId = created.ok ? created.id : "";

    expect(
      dataOf(
        (
          await runAction(
            objectAction,
            "/objects/" + objectId,
            { intent: "update", name: "Офис", address: "ул. Мира, 5" },
            { id: objectId },
          )
        ).result,
      ).ok,
    ).toBe("Карточка объекта сохранена.");
    expect(await clients.getObjectCard("user-a", objectId)).toMatchObject({
      name: "Офис",
      address: "ул. Мира, 5",
    });

    const foreign = await clients.createObject("user-b", {
      name: "Чужой",
      address: null,
      clientId: null,
      note: "",
    });

    expect(
      (
        await runAction(
          objectAction,
          "/objects/x",
          { intent: "update", name: "Нет" },
          { id: foreign.ok ? foreign.id : "" },
        )
      ).thrown?.status,
    ).toBe(404);
  });
});
