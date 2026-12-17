process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryStorageReset } from "../helpers/memory-storage";

const sessionState = vi.hoisted(() => ({
  user: null as { id: string; name: string } | null,
}));

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a", name: "Ada" }),
  optionalSession: async () =>
    sessionState.user ? { user: sessionState.user } : null,
}));

vi.mock("../../app/lib/photos/storage.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/photos/storage.server")
    >();
  const memory = await import("../helpers/memory-storage");

  return {
    ...actual,
    saveUploadBytes: memory.memorySaveUploadBytes,
    readUploadBytes: memory.memoryReadUploadBytes,
    deleteUploadBytes: memory.memoryDeleteUploadBytes,
    savePhotoBytes: memory.memorySaveUploadBytes,
    readPhotoBytes: memory.memoryReadUploadBytes,
    deletePhotoBytes: memory.memoryDeleteUploadBytes,
  };
});

import {
  action as settingsAction,
  loader as settingsLoader,
} from "../../app/routes/_app.brigade";
import {
  action as publicAction,
  loader as publicLoader,
  meta as publicMeta,
} from "../../app/routes/b.$slug";
import { loader as photoLoader } from "../../app/routes/b.$slug_.photos.$id";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type BrigadeSchema = typeof import("../../app/lib/db/brigade-schema");
type ClientsSchema = typeof import("../../app/lib/db/clients-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceSchema = typeof import("../../app/lib/db/price-list-schema");
type Brigade = typeof import("../../app/lib/brigade/brigade.server");
type Photos = typeof import("../../app/lib/photos/photos.server");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let brigadeSchema: BrigadeSchema;
let clientsSchema: ClientsSchema;
let estimatesSchema: EstimatesSchema;
let priceSchema: PriceSchema;
let brigade: Brigade;
let photos: Photos;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
  "base64",
);

type RouteHandler = (args: unknown) => Promise<unknown>;
type RunResult = { result?: unknown; thrown?: Response };

const settingsLoaderRun = settingsLoader as unknown as RouteHandler;
const settingsActionRun = settingsAction as unknown as RouteHandler;
const publicLoaderRun = publicLoader as unknown as RouteHandler;
const publicActionRun = publicAction as unknown as RouteHandler;
const photoLoaderRun = photoLoader as unknown as RouteHandler;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

async function run(
  handler: RouteHandler,
  request: Request,
  params: Record<string, string> = {},
): Promise<RunResult> {
  try {
    const result = await handler({ request, params, context: {} });

    return { result };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function runLoader(
  handler: RouteHandler,
  url: string,
  params: Record<string, string> = {},
): Promise<RunResult> {
  return run(handler, new Request("http://localhost" + url), params);
}

function runAction(
  handler: RouteHandler,
  url: string,
  fields: Record<string, string>,
  params: Record<string, string> = {},
): Promise<RunResult> {
  return run(
    handler,
    new Request("http://localhost" + url, {
      method: "POST",
      body: form(fields),
    }),
    params,
  );
}

function statusOf(result: unknown): number | undefined {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

function loaderDataOf(result: RunResult): Record<string, unknown> {
  return result.result as Record<string, unknown>;
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: id === "user-a" ? "Бригада Ивана" : "Другая бригада",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedSubscription(
  userId = "user-a",
  planId = "team-monthly",
  status:
    | "incomplete"
    | "active"
    | "past_due"
    | "suspended"
    | "rebind_required"
    | "canceled" = "active",
) {
  const now = Date.now();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId,
    status,
    amountMinor: 299_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now - 10 * 24 * 60 * 60 * 1000),
    currentPeriodEnd: new Date(now + 20 * 24 * 60 * 60 * 1000),
  });
}

async function seedProfile(userId = "user-a") {
  await db.insert(estimatesSchema.contractorProfile).values({
    id: randomUUID(),
    userId,
    displayName: "Бригада Ивана",
    phone: "+7 900 111-22-33",
    email: "ivan@example.com",
    address: "Москва, ул. Ленина, 1",
  });
}

async function seedPriceItem(userId = "user-a") {
  await db.insert(priceSchema.priceItem).values({
    id: randomUUID(),
    userId,
    kind: "work",
    name: "Поклейка обоев",
    normalizedName: "поклейка обоев",
    unit: "м²",
    priceMinor: 50_000,
  });
}

async function seedObject(
  userId = "user-a",
  name = "Квартира на Ленина",
): Promise<string> {
  const id = randomUUID();

  await db.insert(clientsSchema.siteObject).values({
    id,
    userId,
    name,
    address: "ул. Ленина, 1",
  });

  return id;
}

async function seedEstimate(
  objectId: string,
  options: {
    userId?: string;
    status?: string;
    title?: string;
  } = {},
): Promise<string> {
  const id = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId ?? "user-a",
    title: options.title ?? "Ремонт кухни",
    objectId,
    status: options.status ?? "completed",
  });

  return id;
}

async function seedPhoto(
  estimateId: string,
  options: {
    userId?: string;
    visible?: boolean;
    kind?: "before" | "after" | "hidden_work" | "other";
  } = {},
): Promise<string> {
  const uploaded = await photos.uploadPhoto(
    options.userId ?? "user-a",
    estimateId,
    {
      declaredMime: "image/png",
      bytes: new Uint8Array(PNG),
      kind: options.kind ?? "after",
      clientVisible: options.visible ?? true,
    },
  );

  if (!uploaded.ok) throw new Error("photo not uploaded");

  return uploaded.photo.id;
}

async function firstPhotoId(
  estimateId: string,
  userId = "user-a",
): Promise<string> {
  const rows = await photos.listPhotosForEstimate(userId, estimateId);

  if (!rows?.[0]) throw new Error("photo not uploaded");

  return rows[0].id;
}

async function seedPage(
  userId = "user-a",
  slug = "remont-kuhni",
  overrides: Partial<typeof brigadeSchema.brigadePage.$inferInsert> = {},
) {
  const [row] = await db
    .insert(brigadeSchema.brigadePage)
    .values({
      id: randomUUID(),
      userId,
      slug,
      enabled: true,
      description: "Ремонт квартир под ключ",
      ...overrides,
    })
    .returning();

  return row!;
}

async function selectPortfolio(objectId: string, userId = "user-a") {
  return brigade.setPortfolioObjects(userId, [objectId]);
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  brigadeSchema = await import("../../app/lib/db/brigade-schema");
  clientsSchema = await import("../../app/lib/db/clients-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceSchema = await import("../../app/lib/db/price-list-schema");
  brigade = await import("../../app/lib/brigade/brigade.server");
  photos = await import("../../app/lib/photos/photos.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  resetRateLimits();
  memoryStorageReset();
  sessionState.user = null;
  await db.delete(brigadeSchema.brigadeLead);
  await db.delete(brigadeSchema.brigadePortfolioObject);
  await db.delete(brigadeSchema.brigadeReview);
  await db.delete(brigadeSchema.brigadePage);
  await db.delete(estimatesSchema.estimateAttachment);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(clientsSchema.siteObject);
  await db.delete(clientsSchema.client);
  await db.delete(priceSchema.priceItem);
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
  await seedSubscription();
  await seedProfile();
});

describe("owner settings route", () => {
  it("is gated on the server for a lower plan", async () => {
    await db.delete(billingSchema.subscription);
    await seedSubscription("user-a", "pro-monthly");

    const loaded = await runLoader(settingsLoaderRun, "/brigade");

    expect(statusOf(loaded.result)).toBe(403);
    expect(dataOf(loaded.result).allowed).toBe(false);

    const action = await runAction(settingsActionRun, "/brigade", {
      intent: "save-settings",
      slug: "remont-kuhni",
      enabled: "1",
    });

    expect(statusOf(action.result)).toBe(403);
    expect(await brigade.getPageForUser("user-a")).toBeNull();
  });

  it("saves the address, switches and contact choices", async () => {
    const loaded = await runLoader(settingsLoaderRun, "/brigade");

    expect(loaderDataOf(loaded).allowed).toBe(true);
    expect(loaderDataOf(loaded).page).toBeNull();
    expect(loaderDataOf(loaded).suggestedSlug).toBe("brigada-ivana");

    const saved = await runAction(settingsActionRun, "/brigade", {
      intent: "save-settings",
      slug: "  Remont-Kuhni ",
      description: "  Ремонт квартир  ",
      enabled: "1",
      showPrices: "1",
      showPortfolio: "1",
      showContacts: "1",
      showPhone: "1",
      showLeadForm: "1",
    });

    expect(dataOf(saved.result).ok).toBe("Страница включена.");
    expect(await brigade.getPageForUser("user-a")).toMatchObject({
      slug: "remont-kuhni",
      description: "Ремонт квартир",
      enabled: true,
      showPrices: true,
      showPortfolio: true,
      showContacts: true,
      showPhone: true,
      showEmail: false,
      showAddress: false,
      showLeadForm: true,
    });
  });

  it("refuses a reserved and an already taken address", async () => {
    const reserved = await runAction(settingsActionRun, "/brigade", {
      intent: "save-settings",
      slug: "api",
      enabled: "1",
    });

    expect(statusOf(reserved.result)).toBe(400);
    expect(await brigade.getPageForUser("user-a")).toBeNull();

    await seedPage("user-b", "zanyato");

    const taken = await runAction(settingsActionRun, "/brigade", {
      intent: "save-settings",
      slug: "zanyato",
      enabled: "1",
    });

    expect(statusOf(taken.result)).toBe(400);
    expect(await brigade.getPageForUser("user-a")).toBeNull();
  });
});

describe("public page route", () => {
  it("serves the profile, price highlights, portfolio and reviews", async () => {
    await seedPriceItem();
    const objectId = await seedObject();
    const estimateId = await seedEstimate(objectId);
    await seedPhoto(estimateId, { visible: true });
    await seedPhoto(estimateId, { visible: false, kind: "hidden_work" });
    await seedPage();
    await selectPortfolio(objectId);
    await brigade.createReview("user-a", {
      authorName: "Анна",
      text: "Сделали быстро и аккуратно.",
    });

    const loaded = await runLoader(publicLoaderRun, "/b/remont-kuhni", {
      slug: "remont-kuhni",
    });
    const data = loaderDataOf(loaded);
    const view = data.view as Record<string, unknown>;

    expect(data.indexable).toBe(true);
    expect(view.name).toBe("Бригада Ивана");
    expect(view.description).toBe("Ремонт квартир под ключ");
    expect(view.prices).toMatchObject([
      { name: "Поклейка обоев", unit: "м²", priceLabel: "500 ₽" },
    ]);
    expect(view.portfolio).toMatchObject([{ name: "Квартира на Ленина" }]);
    expect((view.portfolio as { photos: unknown[] }[])[0]?.photos).toHaveLength(
      1,
    );
    expect(view.reviews).toMatchObject([{ authorName: "Анна" }]);

    const robots = (
      publicMeta({ loaderData: data } as never) as {
        name?: string;
        content?: string;
      }[]
    ).find((entry) => entry.name === "robots");

    expect(robots?.content).toBe("index, follow");
  });

  it("answers a disabled page with 404 and lets only the owner preview it", async () => {
    await seedPage("user-a", "remont-kuhni", { enabled: false });

    const guest = await runLoader(publicLoaderRun, "/b/remont-kuhni", {
      slug: "remont-kuhni",
    });

    expect(guest.thrown?.status).toBe(404);

    sessionState.user = { id: "user-a", name: "Ada" };

    const preview = await runLoader(
      publicLoaderRun,
      "/b/remont-kuhni?preview=1",
      { slug: "remont-kuhni" },
    );

    expect(loaderDataOf(preview).preview).toBe(true);
    expect(loaderDataOf(preview).indexable).toBe(false);

    const robots = (
      publicMeta({
        loaderData: loaderDataOf(preview),
      } as never) as { name?: string; content?: string }[]
    ).find((entry) => entry.name === "robots");

    expect(robots?.content).toBe("noindex, nofollow");

    sessionState.user = { id: "user-b", name: "Other" };

    const foreignPreview = await runLoader(
      publicLoaderRun,
      "/b/remont-kuhni?preview=1",
      { slug: "remont-kuhni" },
    );

    expect(foreignPreview.thrown?.status).toBe(404);
  });

  it("answers a downgraded page with 404 even for the owner", async () => {
    await seedPage();
    await db.delete(billingSchema.subscription);
    await seedSubscription("user-a", "pro-monthly");
    sessionState.user = { id: "user-a", name: "Ada" };

    const loaded = await runLoader(
      publicLoaderRun,
      "/b/remont-kuhni?preview=1",
      { slug: "remont-kuhni" },
    );

    expect(loaded.thrown?.status).toBe(404);
  });

  it("does not serve another owner's page", async () => {
    await seedPage("user-b", "chuzhaya");

    const loaded = await runLoader(publicLoaderRun, "/b/chuzhaya", {
      slug: "chuzhaya",
    });

    expect(loaded.thrown?.status).toBe(404);
  });
});

describe("lead form", () => {
  it("stores a lead and shows it in the owner inbox", async () => {
    await seedPage();

    const submitted = await runAction(
      publicActionRun,
      "/b/remont-kuhni",
      {
        name: " Мария ",
        phone: "+7 900 111-22-33",
        message: " Нужен ремонт кухни ",
      },
      { slug: "remont-kuhni" },
    );

    expect(dataOf(submitted.result).ok).toContain("Заявка отправлена");

    const leads = await brigade.listBrigadeLeads("user-a");

    expect(leads).toMatchObject([
      {
        name: "Мария",
        phone: "+7 900 111-22-33",
        message: "Нужен ремонт кухни",
        source: "brigade-page",
      },
    ]);

    const loaded = await runLoader(settingsLoaderRun, "/brigade");
    const payload = loaderDataOf(loaded);

    expect(payload.leadCount).toBe(1);
    expect(payload.leads).toMatchObject([{ name: "Мария" }]);
  });

  it("rejects invalid input, the hidden trap, a hidden form and a disabled page", async () => {
    await seedPage();

    const invalid = await runAction(
      publicActionRun,
      "/b/remont-kuhni",
      { name: "Мария", phone: "123" },
      { slug: "remont-kuhni" },
    );

    expect(statusOf(invalid.result)).toBe(400);

    const trap = await runAction(
      publicActionRun,
      "/b/remont-kuhni",
      {
        name: "Бот",
        phone: "+7 900 111-22-33",
        website: "https://spam.example",
      },
      { slug: "remont-kuhni" },
    );

    expect(dataOf(trap.result).ok).toContain("Заявка отправлена");
    expect(await brigade.listBrigadeLeads("user-a")).toEqual([]);

    await db
      .update(brigadeSchema.brigadePage)
      .set({ showLeadForm: false })
      .where(eq(brigadeSchema.brigadePage.userId, "user-a"));

    const hidden = await runAction(
      publicActionRun,
      "/b/remont-kuhni",
      { name: "Мария", phone: "+7 900 111-22-33" },
      { slug: "remont-kuhni" },
    );

    expect(statusOf(hidden.result)).toBe(409);

    await db
      .update(brigadeSchema.brigadePage)
      .set({ enabled: false })
      .where(eq(brigadeSchema.brigadePage.userId, "user-a"));

    const disabled = await runAction(
      publicActionRun,
      "/b/remont-kuhni",
      { name: "Мария", phone: "+7 900 111-22-33" },
      { slug: "remont-kuhni" },
    );

    expect(disabled.thrown?.status).toBe(404);
    expect(await brigade.listBrigadeLeads("user-a")).toEqual([]);
  });

  it("rate limits repeated submissions", async () => {
    await seedPage();

    for (let index = 0; index < 5; index += 1) {
      const accepted = await runAction(
        publicActionRun,
        "/b/remont-kuhni",
        { name: "Мария", phone: "+7 900 111-22-33" },
        { slug: "remont-kuhni" },
      );

      expect(dataOf(accepted.result).ok).toContain("Заявка отправлена");
    }

    const blocked = await runAction(
      publicActionRun,
      "/b/remont-kuhni",
      { name: "Мария", phone: "+7 900 111-22-33" },
      { slug: "remont-kuhni" },
    );

    expect(blocked.thrown?.status).toBe(429);
    expect(await brigade.listBrigadeLeads("user-a")).toHaveLength(5);
  });
});

describe("portfolio photo route", () => {
  it("serves a visible completed photo and hides the rest", async () => {
    const objectId = await seedObject();
    const estimateId = await seedEstimate(objectId);
    await seedPhoto(estimateId, { visible: true });
    await seedPhoto(estimateId, { visible: false, kind: "hidden_work" });
    const visibleId = await firstPhotoId(estimateId);
    const hiddenId = (
      (await photos.listPhotosForEstimate("user-a", estimateId)) ?? []
    ).find((photo) => !photo.clientVisible)?.id as string;
    const otherEstimate = await seedEstimate(objectId, {
      status: "in_progress",
      title: "Ещё в работе",
    });
    await seedPhoto(otherEstimate, { visible: true });
    const inProgressId = await firstPhotoId(otherEstimate);

    await seedPage();
    await selectPortfolio(objectId);

    const served = await runLoader(
      photoLoaderRun,
      "/b/remont-kuhni/photos/" + visibleId,
      { slug: "remont-kuhni", id: visibleId },
    );
    const response = served.result as Response;

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array(PNG),
    );

    expect(
      (
        await runLoader(photoLoaderRun, "/b/remont-kuhni/photos/" + hiddenId, {
          slug: "remont-kuhni",
          id: hiddenId,
        })
      ).thrown?.status,
    ).toBe(404);

    expect(
      (
        await runLoader(
          photoLoaderRun,
          "/b/remont-kuhni/photos/" + inProgressId,
          { slug: "remont-kuhni", id: inProgressId },
        )
      ).thrown?.status,
    ).toBe(404);
  });

  it("does not serve a photo of a portfolio object the owner did not choose", async () => {
    const chosen = await seedObject("user-a", "Выбранный");
    const other = await seedObject("user-a", "Другой");
    const estimateId = await seedEstimate(other);
    await seedPhoto(estimateId, { visible: true });
    const photoId = await firstPhotoId(estimateId);

    await seedPage();
    await selectPortfolio(chosen);

    const loaded = await runLoader(
      photoLoaderRun,
      "/b/remont-kuhni/photos/" + photoId,
      { slug: "remont-kuhni", id: photoId },
    );

    expect(loaded.thrown?.status).toBe(404);
  });
});
