process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { action as editorAction } from "../../app/routes/_app.estimates.$id";
import { action as packageEditAction } from "../../app/routes/_app.price-list.packages.$id";
import { action as packageNewAction } from "../../app/routes/_app.price-list.packages.new";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceSchema = typeof import("../../app/lib/db/price-list-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type Packages = typeof import("../../app/lib/price-list/packages.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let priceSchema: PriceSchema;
let estimates: Estimates;
let priceItems: PriceItems;
let packages: Packages;

type RouteHandler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      data.append(name, entry);
    }
  }

  return data;
}

async function run(
  action: unknown,
  fields: Record<string, string | string[]>,
  options: { url?: string; params?: Record<string, string> } = {},
): Promise<{ result?: unknown; thrown?: Response }> {
  const handler = action as RouteHandler;

  try {
    const result = await handler({
      request: new Request(options.url ?? "http://localhost/price-list", {
        method: "POST",
        body: form(fields),
      }),
      params: options.params ?? {},
      context: {},
    });

    return { result };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function statusOf(result: unknown): number | undefined {
  return (result as { init?: { status?: number } })?.init?.status ?? 200;
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createPriceItem(userId = "user-a") {
  const result = await priceItems.createPriceItem(userId, {
    kind: "work",
    name: "Укладка плитки",
    unit: "м²",
    priceMinor: 120_000,
    costMinor: 70_000,
    category: "Плитка",
    sku: null,
    supplier: null,
  });

  if (!result.ok) throw new Error("not created");

  return result.id;
}

async function estimateWithSection(userId = "user-a") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  return { estimateId, sectionId: sectionId! };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceSchema = await import("../../app/lib/db/price-list-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");
  packages = await import("../../app/lib/price-list/packages.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(priceSchema.pricePackageItem);
  await db.delete(priceSchema.pricePackage);
  await db.delete(priceSchema.workMaterial);
  await db.delete(priceSchema.priceItem);
  await db.delete(authSchema.user);

  await seedUser("user-a");
});

describe("package routes", () => {
  it("creates a package and redirects to its edit page", async () => {
    const outcome = await run(
      packageNewAction,
      {
        name: "Санузел",
        description: "Типовой набор",
        category: "Ванная",
      },
      { url: "http://localhost/price-list/packages/new" },
    );

    expect(outcome.thrown?.status).toBe(302);

    const [saved] = await packages.listPricePackages("user-a");

    expect(saved).toMatchObject({
      name: "Санузел",
      description: "Типовой набор",
      category: "Ванная",
      lineCount: 0,
    });
    expect(outcome.thrown?.headers.get("Location")).toBe(
      "/price-list/packages/" + saved?.id,
    );
  });

  it("rejects a package without a name", async () => {
    const outcome = await run(
      packageNewAction,
      { name: "   " },
      { url: "http://localhost/price-list/packages/new" },
    );

    expect(outcome.thrown).toBeUndefined();
    expect(statusOf(outcome.result)).toBe(400);
    await expect(packages.listPricePackages("user-a")).resolves.toEqual([]);
  });

  it("adds, edits and removes a package line", async () => {
    const priceItemId = await createPriceItem();
    const packageId = await packages.createPricePackage("user-a", {
      name: "Санузел",
      description: "",
      category: "",
      lines: [],
    });
    const url = "http://localhost/price-list/packages/" + packageId;

    const added = await run(
      packageEditAction,
      { intent: "add-line", priceItemId, quantity: "2" },
      { url, params: { id: packageId } },
    );

    expect(added.thrown).toBeUndefined();
    expect(statusOf(added.result)).toBe(200);

    const detail = await packages.getPricePackageForUser("user-a", packageId);
    const lineId = detail!.items[0]!.id;

    expect(detail?.items[0]).toMatchObject({
      quantityMilli: 2_000,
      unitPriceMinor: 120_000,
      costPriceMinor: 70_000,
    });

    await run(
      packageEditAction,
      { intent: "save-line", lineId, quantity: "5" },
      { url, params: { id: packageId } },
    );

    expect(
      (await packages.getPricePackageForUser("user-a", packageId))?.items[0]
        ?.quantityMilli,
    ).toBe(5_000);

    await run(
      packageEditAction,
      { intent: "remove-line", lineId },
      { url, params: { id: packageId } },
    );

    expect(
      (await packages.getPricePackageForUser("user-a", packageId))?.items,
    ).toEqual([]);
  });

  it("saves package name and notes", async () => {
    const packageId = await packages.createPricePackage("user-a", {
      name: "Старое",
      description: "",
      category: "",
      lines: [],
    });

    const outcome = await run(
      packageEditAction,
      {
        intent: "save",
        name: "Новое",
        description: "Описание",
        category: "Ванная",
      },
      {
        url: "http://localhost/price-list/packages/" + packageId,
        params: { id: packageId },
      },
    );

    expect(outcome.thrown).toBeUndefined();
    expect(
      await packages.getPricePackageForUser("user-a", packageId),
    ).toMatchObject({
      name: "Новое",
      description: "Описание",
      category: "Ванная",
    });
  });

  it("answers a foreign package with 404", async () => {
    await seedUser("user-b");
    const foreign = await packages.createPricePackage("user-b", {
      name: "Чужой",
      description: "",
      category: "",
      lines: [],
    });

    const outcome = await run(
      packageEditAction,
      { intent: "save", name: "Взлом", description: "", category: "" },
      {
        url: "http://localhost/price-list/packages/" + foreign,
        params: { id: foreign },
      },
    );

    expect(outcome.thrown?.status).toBe(404);
  });
});

describe("editor package actions", () => {
  it("saves a section as a package", async () => {
    const priceItemId = await createPriceItem();
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      priceItemId,
    );

    const outcome = await run(
      editorAction,
      {
        intent: "create-package-from-section",
        sectionId,
        name: "Ванная под ключ",
      },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown).toBeUndefined();

    const [saved] = await packages.listPricePackages("user-a");

    expect(saved).toMatchObject({ name: "Ванная под ключ", lineCount: 1 });
  });

  it("saves selected lines as a package", async () => {
    const priceItemId = await createPriceItem();
    const { estimateId, sectionId } = await estimateWithSection();

    const lineId = await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      priceItemId,
    );

    const outcome = await run(
      editorAction,
      {
        intent: "create-package-from-items",
        name: "Выборка",
        itemIds: [lineId!],
      },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown).toBeUndefined();
    expect((await packages.listPricePackages("user-a"))[0]).toMatchObject({
      name: "Выборка",
      lineCount: 1,
    });
  });

  it("inserts a package into a section and into a new section", async () => {
    const priceItemId = await createPriceItem();
    const { estimateId, sectionId } = await estimateWithSection();

    await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      priceItemId,
    );
    const packageId = await packages.createPricePackageFromSection(
      "user-a",
      estimateId,
      sectionId,
      "Пакет",
    );

    const intoSection = await run(
      editorAction,
      { intent: "insert-price-package", packageId: packageId!, sectionId },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(intoSection.thrown).toBeUndefined();

    const intoNew = await run(
      editorAction,
      {
        intent: "insert-price-package",
        packageId: packageId!,
        sectionId: "",
        newSectionTitle: "Из пакета",
      },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(intoNew.thrown).toBeUndefined();

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.sections[1]?.title).toBe("Из пакета");
    expect(detail?.sections[1]?.items[0]).toMatchObject({
      name: "Укладка плитки",
      unitPriceMinor: 120_000,
      quantityMilli: 1_000,
    });
  });

  it("answers a foreign package with 404 and writes no line", async () => {
    await seedUser("user-b");
    const foreign = await packages.createPricePackage("user-b", {
      name: "Чужой",
      description: "",
      category: "",
      lines: [
        {
          priceItemId: null,
          parentIndex: null,
          kind: "free",
          name: "Строка",
          unit: "шт.",
          quantityMilli: 1_000,
          unitPriceMinor: 100,
          costPriceMinor: 0,
          normQuantityMilli: 0,
          wasteBasisPoints: 0,
          clientVisible: true,
        },
      ],
    });
    const { estimateId, sectionId } = await estimateWithSection();

    const outcome = await run(
      editorAction,
      { intent: "insert-price-package", packageId: foreign, sectionId },
      {
        url: "http://localhost/estimates/" + estimateId,
        params: { id: estimateId },
      },
    );

    expect(outcome.thrown?.status).toBe(404);
    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.sections[0]
        ?.items,
    ).toEqual([]);
  });
});
