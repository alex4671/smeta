process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { seedProPlan } from "./plan-fixture";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import {
  action as procurementAction,
  loader as procurementLoader,
} from "../../app/routes/_app.estimates_.$id.procurement";
import { loader as shareLoader } from "../../app/routes/s.$token";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ProcurementSchema = typeof import("../../app/lib/db/procurement-schema");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type PdfView = typeof import("../../app/lib/estimates/pdf-view");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let procurementSchema: ProcurementSchema;
let notificationsSchema: NotificationsSchema;
let estimates: Estimates;
let priceItems: PriceItems;
let share: Share;
let pdfView: PdfView;
let resetRateLimits: () => void;

type RouteHandler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

function requestFor(
  path: string,
  method: "GET" | "POST",
  fields: Record<string, string> = {},
): Request {
  return new Request("http://localhost" + path, {
    method,
    headers: {
      "x-forwarded-for": "203.0.113.33",
      "user-agent": "Mozilla/5.0 Procurement Route Test",
      origin: "http://localhost",
    },
    ...(method === "POST" ? { body: form(fields) } : {}),
  });
}

async function run(
  handler: unknown,
  request: Request,
  params: Record<string, string>,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    return {
      result: await (handler as RouteHandler)({ request, params, context: {} }),
    };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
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

async function createPriceItem(
  userId: string,
  kind: "work" | "material",
  name: string,
  priceMinor: number,
  costMinor: number,
  supplier: string | null = null,
  category = "",
) {
  const result = await priceItems.createPriceItem(userId, {
    kind,
    name,
    unit: "м²",
    priceMinor,
    costMinor,
    category,
    sku: null,
    supplier,
  });

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

async function estimateWithMaterial(userId = "user-a", quantityMilli = 1_000) {
  const materialId = await createPriceItem(
    userId,
    "material",
    "Керамогранит",
    90_000,
    50_000,
    "Стройбаза",
    "Плитка",
  );
  const workId = await createPriceItem(
    userId,
    "work",
    "Укладка плитки",
    150_000,
    80_000,
  );
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Санузел");

  if (!sectionId) throw new Error("section not created");

  const workLineId = await estimates.insertPriceItemLine(
    userId,
    estimateId,
    sectionId,
    workId,
  );

  if (!workLineId) throw new Error("work line not inserted");

  await estimates.saveItem(userId, estimateId, sectionId, workLineId, {
    name: "Укладка плитки",
    unit: "м²",
    quantityMilli,
    unitPriceMinor: 150_000,
    costPriceMinor: 80_000,
  });

  const attached = await estimates.attachMaterialToItem(
    userId,
    estimateId,
    sectionId,
    workLineId,
    materialId,
    { normQuantityMilli: 1_050, wasteBasisPoints: 1_000 },
  );

  if (!attached.ok) throw new Error("material not attached");

  return { estimateId, sectionId, workLineId, lineId: attached.id };
}

async function load(estimateId: string) {
  return run(
    procurementLoader,
    requestFor("/estimates/" + estimateId + "/procurement", "GET"),
    { id: estimateId },
  );
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const rateLimit = await import("../../app/lib/auth/rate-limit.server");
  const dbModule = await import("../../app/lib/db/db.server");

  resetRateLimits = rateLimit.resetRateLimits;
  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  procurementSchema = await import("../../app/lib/db/procurement-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");
  share = await import("../../app/lib/estimates/share-token.server");
  pdfView = await import("../../app/lib/estimates/pdf-view");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  resetRateLimits();
  await db.delete(procurementSchema.estimateProcurementOffer);
  await db.delete(procurementSchema.estimateProcurementItem);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateMaterialActual);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  const priceSchema = await import("../../app/lib/db/price-list-schema");

  await db.delete(priceSchema.workMaterial);
  await db.delete(priceSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedProPlan(db, "user-a");
  await seedUser("user-b");
});

describe("the procurement page", () => {
  it("builds the list from the estimate with norm, waste and grouping", async () => {
    const { estimateId } = await estimateWithMaterial("user-a", 10_000);
    const page = await load(estimateId);
    const data = page.result as {
      groups: Array<{
        supplierLabel: string;
        positions: number;
        categories: Array<{
          categoryLabel: string;
          rows: Array<{
            id: string;
            name: string;
            quantityInput: string;
            status: string;
            costMinor: number;
          }>;
        }>;
      }>;
      summary: {
        positions: number;
        planCostLabel: string;
        costLabel: string;
        differenceMinor: number;
        counts: Record<string, number>;
      };
      variantLabel: string;
    };

    expect(page.thrown).toBeUndefined();
    expect(data.variantLabel).toBe("Стандарт");
    expect(data.groups).toHaveLength(1);
    expect(data.groups[0]?.supplierLabel).toBe("Стройбаза");
    expect(data.groups[0]?.categories[0]?.categoryLabel).toBe("Плитка");
    expect(data.groups[0]?.categories[0]?.rows[0]).toMatchObject({
      name: "Керамогранит",
      quantityInput: "11,55",
      status: "needed",
      costMinor: 577_500,
    });
    expect(data.summary).toMatchObject({
      positions: 1,
      planCostLabel: "5 775 ₽",
      costLabel: "5 775 ₽",
      differenceMinor: 0,
      counts: { needed: 1, ordered: 0, purchased: 0, not_needed: 0 },
    });
  });

  it("saves a status, a manual quantity, a supplier and a note", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();
    const saved = await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "save-procurement",
        itemId: lineId,
        status: "ordered",
        quantity: "12",
        supplier: "Плитка-Плюс",
        note: "Ждать 3 дня",
      }),
      { id: estimateId },
    );

    expect(saved.thrown).toBeUndefined();
    expect(dataOf(saved.result)).toMatchObject({ ok: "Отметка сохранена." });

    const page = await load(estimateId);
    const data = page.result as {
      groups: Array<{
        categories: Array<{
          rows: Array<Record<string, unknown>>;
        }>;
      }>;
      summary: {
        planCostLabel: string;
        costLabel: string;
        differenceMinor: number;
        counts: Record<string, number>;
      };
    };

    expect(data.groups[0]?.categories[0]?.rows[0]).toMatchObject({
      status: "ordered",
      statusLabel: "Заказано",
      quantityInput: "12",
      quantityOverridden: true,
      supplierLabel: "Плитка-Плюс",
      note: "Ждать 3 дня",
      costMinor: 600_000,
    });
    expect(data.summary).toMatchObject({
      planCostLabel: "577,50 ₽",
      costLabel: "6 000 ₽",
      differenceMinor: 542_250,
      counts: { needed: 0, ordered: 1, purchased: 0, not_needed: 0 },
    });
  });

  it("recomputes the quantity after the estimate changes and keeps the mark", async () => {
    const { estimateId, sectionId, workLineId, lineId } =
      await estimateWithMaterial();

    await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "save-procurement",
        itemId: lineId,
        status: "purchased",
        quantity: "",
        supplier: "",
        note: "Куплено",
      }),
      { id: estimateId },
    );
    await estimates.saveItem("user-a", estimateId, sectionId, workLineId, {
      name: "Укладка плитки",
      unit: "м²",
      quantityMilli: 20_000,
      unitPriceMinor: 150_000,
    });

    const page = await load(estimateId);
    const data = page.result as {
      groups: Array<{
        categories: Array<{ rows: Array<Record<string, unknown>> }>;
      }>;
    };

    expect(data.groups[0]?.categories[0]?.rows[0]).toMatchObject({
      status: "purchased",
      statusLabel: "Куплено",
      quantityInput: "23,1",
      quantityOverridden: false,
      note: "Куплено",
      costMinor: 1_155_000,
    });
  });

  it("keeps a deleted material readable without breaking the list", async () => {
    const { estimateId, sectionId, lineId } = await estimateWithMaterial();

    await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "save-procurement",
        itemId: lineId,
        status: "ordered",
        quantity: "",
        supplier: "",
        note: "Заказ отменён",
      }),
      { id: estimateId },
    );
    await estimates.deleteItem("user-a", estimateId, sectionId, lineId);

    const page = await load(estimateId);
    const data = page.result as {
      groups: unknown[];
      detached: Array<Record<string, unknown>>;
      summary: { positions: number; planCostLabel: string };
    };

    expect(page.thrown).toBeUndefined();
    expect(data.groups).toEqual([]);
    expect(data.summary).toMatchObject({
      positions: 0,
      planCostLabel: "0 ₽",
    });
    expect(data.detached).toEqual([
      expect.objectContaining({
        name: "Керамогранит",
        statusLabel: "Заказано",
        note: "Заказ отменён",
      }),
    ]);
  });

  it("answers a foreign estimate with 404 for the page and the action", async () => {
    const { estimateId, lineId } = await estimateWithMaterial("user-b");

    expect((await load(estimateId)).thrown?.status).toBe(404);

    const saved = await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "save-procurement",
        itemId: lineId,
        status: "ordered",
        quantity: "",
        supplier: "",
        note: "",
      }),
      { id: estimateId },
    );

    expect(saved.thrown?.status).toBe(404);
  });

  it("adds, chooses and deletes manual supplier prices", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();

    const added = await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "add-offer",
        itemId: lineId,
        offerSupplier: "Плитка-Плюс",
        offerPrice: "470",
        offerNote: "Со склада",
      }),
      { id: estimateId },
    );

    expect(dataOf(added.result)).toMatchObject({
      ok: "Цена поставщика добавлена.",
    });

    let page = await load(estimateId);
    let data = page.result as {
      extras: Record<
        string,
        { offers: Array<{ id: string; supplier: string; isBest: boolean }> }
      >;
    };

    expect(data.extras[lineId]?.offers).toEqual([
      expect.objectContaining({ supplier: "Плитка-Плюс", isBest: false }),
    ]);
    const offerId = data.extras[lineId]?.offers[0]?.id;

    if (!offerId) throw new Error("offer not found");

    await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "choose-offer",
        itemId: lineId,
        offerId,
      }),
      { id: estimateId },
    );

    page = await load(estimateId);
    data = page.result as typeof data;
    const chosen = page.result as {
      groups: Array<{
        categories: Array<{ rows: Array<Record<string, unknown>> }>;
      }>;
    };

    expect(chosen.groups[0]?.categories[0]?.rows[0]).toMatchObject({
      supplierLabel: "Плитка-Плюс",
      supplierOverride: "Плитка-Плюс",
    });

    await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "delete-offer",
        itemId: lineId,
        offerId,
      }),
      { id: estimateId },
    );

    page = await load(estimateId);
    data = page.result as typeof data;
    expect(data.extras[lineId]?.offers).toEqual([]);
  });
});

describe("the client never sees the procurement list", () => {
  it("keeps suppliers, offers, statuses and notes out of the shared document", async () => {
    const { estimateId, lineId } = await estimateWithMaterial();

    await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "save-procurement",
        itemId: lineId,
        status: "purchased",
        quantity: "12",
        supplier: "Секрет-Поставщик-33",
        note: "Секретная заметка закупщика",
      }),
      { id: estimateId },
    );
    await run(
      procurementAction,
      requestFor("/estimates/" + estimateId + "/procurement", "POST", {
        intent: "add-offer",
        itemId: lineId,
        offerSupplier: "Секретный магазин",
        offerPrice: "470",
        offerNote: "Секретная цена",
      }),
      { id: estimateId },
    );

    const issued = await share.issueShareLink("user-a", estimateId);

    if (!issued) throw new Error("link not issued");

    const publicPage = await run(
      shareLoader,
      requestFor("/s/" + issued.token, "GET"),
      { token: issued.token },
    );

    expect(publicPage.thrown).toBeUndefined();

    const pageText = JSON.stringify(publicPage.result);
    expect(pageText).toContain("Керамогранит");
    expect(pageText).not.toContain("Секрет-Поставщик-33");
    expect(pageText).not.toContain("Секретный магазин");
    expect(pageText).not.toContain("Секретная заметка закупщика");
    expect(pageText).not.toContain("Секретная цена");
    expect(pageText).not.toContain("Куплено");

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    if (!detail) throw new Error("estimate not found");

    const pdfText = JSON.stringify(pdfView.buildEstimatePdfView(detail, null));
    expect(pdfText).not.toContain("Секрет-Поставщик-33");
    expect(pdfText).not.toContain("Секретный магазин");
    expect(pdfText).not.toContain("Секретная заметка закупщика");
    expect(pdfText).not.toContain("Секретная цена");
    expect(pdfText).not.toContain("marginMinor");
  });
});
