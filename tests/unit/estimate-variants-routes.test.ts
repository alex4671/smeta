process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { seedProPlan } from "./plan-fixture";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { action as editorAction } from "../../app/routes/_app.estimates.$id";
import {
  action as shareAction,
  loader as shareLoader,
} from "../../app/routes/s.$token";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");
type Approvals = typeof import("../../app/lib/estimates/approval.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let notificationsSchema: NotificationsSchema;
let estimates: Estimates;
let statusServer: StatusServer;
let approvals: Approvals;
let share: Share;
let revisions: Revisions;

const IP = "203.0.113.77";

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
  const headers = new Headers({
    "x-forwarded-for": IP,
    "user-agent": "Mozilla/5.0 Variant Route Test",
    origin: "http://localhost",
  });

  return new Request("http://localhost" + path, {
    method,
    headers,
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

function statusOf(result: unknown): number {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function addLine(
  estimateId: string,
  sectionId: string,
  name: string,
  unitPriceMinor: number,
  variantGroup: "standard" | "comfort" | "premium" | null,
  quantityMilli = 1_000,
) {
  const id = await estimates.addItem("user-a", estimateId, sectionId, {
    name,
    unit: "м²",
    quantityMilli,
    unitPriceMinor,
  });

  if (!id) throw new Error("line not created");

  await estimates.saveItem("user-a", estimateId, sectionId, id, {
    name,
    unit: "м²",
    quantityMilli,
    unitPriceMinor,
    variantGroup,
    clientVisible: true,
  });
}

async function threeVariants() {
  const estimateId = await estimates.createEstimate("user-a");
  const sectionId = await estimates.addSection("user-a", estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await addLine(estimateId, sectionId, "Укладка плитки", 100_000, null, 10_000);
  await addLine(estimateId, sectionId, "Затирка", 5_000, null);
  await addLine(
    estimateId,
    sectionId,
    "Плитка стандарт",
    10_000,
    "standard",
    10_000,
  );
  await addLine(
    estimateId,
    sectionId,
    "Плитка комфорт",
    20_000,
    "comfort",
    10_000,
  );
  await addLine(
    estimateId,
    sectionId,
    "Плитка премиум",
    30_000,
    "premium",
    10_000,
  );

  return { estimateId, sectionId };
}

async function sharedThreeVariants() {
  const seeded = await threeVariants();

  await statusServer.moveEstimateStatus("user-a", seeded.estimateId, "send");
  const issued = await share.issueShareLink("user-a", seeded.estimateId);

  if (!issued) throw new Error("link not issued");

  return { ...seeded, token: issued.token };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const { resetRateLimits } =
    await import("../../app/lib/auth/rate-limit.server");
  const dbModule = await import("../../app/lib/db/db.server");

  resetRateLimits();
  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");
  approvals = await import("../../app/lib/estimates/approval.server");
  share = await import("../../app/lib/estimates/share-token.server");
  revisions = await import("../../app/lib/estimates/revisions.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  const { resetRateLimits } =
    await import("../../app/lib/auth/rate-limit.server");

  resetRateLimits();
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedProPlan(db, "user-a");
});

describe("the public variant switcher", () => {
  it("saves the customer's choice and shows all three totals", async () => {
    const { estimateId, token } = await sharedThreeVariants();
    const page = await run(shareLoader, requestFor("/s/" + token, "GET"), {
      token,
    });
    const data = page.result as {
      variants: Array<{ key: string; active: boolean; totalLabel: string }>;
      activeVariantLabel: string;
      variantLocked: boolean;
    };

    expect(data.variants.map((variant) => variant.key)).toEqual([
      "standard",
      "comfort",
      "premium",
    ]);
    expect(data.variants.map((variant) => variant.totalLabel)).toEqual([
      "11 050 ₽",
      "12 050 ₽",
      "13 050 ₽",
    ]);
    expect(data.variants.find((variant) => variant.active)?.key).toBe(
      "standard",
    );
    expect(data.activeVariantLabel).toBe("Стандарт");
    expect(data.variantLocked).toBe(false);

    const selected = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "select-variant",
        variant: "comfort",
      }),
      { token },
    );

    expect(statusOf(selected.result)).toBe(200);
    expect(dataOf(selected.result)).toMatchObject({
      ok: "Вариант «Комфорт» выбран.",
    });
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({
      activeVariant: "comfort",
      totalMinor: 1_205_000,
    });

    const again = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "select-variant",
        variant: "comfort",
      }),
      { token },
    );

    expect(statusOf(again.result)).toBe(200);
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ activeVariant: "comfort", totalMinor: 1_205_000 });
  });

  it("refuses an unknown variant with a 400", async () => {
    const { token } = await sharedThreeVariants();
    const response = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "select-variant",
        variant: "gold",
      }),
      { token },
    );

    expect(statusOf(response.result)).toBe(400);
    expect(dataOf(response.result).error).toBe("Выберите вариант бюджета.");
  });

  it("freezes the choice after approval and keeps the approved sum", async () => {
    const { estimateId, token } = await sharedThreeVariants();

    await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "select-variant",
        variant: "comfort",
      }),
      { token },
    );
    const approved = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "approve",
        name: "Иван Петров",
        phone: "+7 900 111-22-33",
        email: "",
        comment: "",
        consent: "yes",
      }),
      { token },
    );

    expect(statusOf(approved.result)).toBe(200);

    const blocked = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "select-variant",
        variant: "premium",
      }),
      { token },
    );

    expect(statusOf(blocked.result)).toBe(409);
    expect(dataOf(blocked.result).error).toContain("зафиксирован");
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({
      status: "approved",
      activeVariant: "comfort",
      totalMinor: 1_205_000,
    });
  });
});

describe("approval evidence and the variant", () => {
  it("records the approved variant and snapshots it when the latest version differs", async () => {
    const { estimateId, token } = await sharedThreeVariants();
    // A version saved before the customer made a choice would prove the
    // standard sum, so approval must take a fresh snapshot of the offer.
    const first = await revisions.createEstimateRevision("user-a", estimateId, {
      label: "Стандарт",
    });

    expect(first?.snapshot.estimate.activeVariant).toBe("standard");

    await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "select-variant",
        variant: "premium",
      }),
      { token },
    );
    const approved = await run(
      shareAction,
      requestFor("/s/" + token, "POST", {
        intent: "approve",
        name: "Мария Иванова",
        phone: "+7 900 222-33-44",
        email: "",
        comment: "",
        consent: "yes",
      }),
      { token },
    );

    expect(statusOf(approved.result)).toBe(200);

    const rows = await approvals.listEstimateApprovals("user-a", estimateId);

    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toMatchObject({
      kind: "approved",
      name: "Мария Иванова",
      variant: "premium",
      revisionNumber: 2,
    });

    const snapshot = await revisions.getEstimateRevisionForUser(
      "user-a",
      estimateId,
      rows![0]!.revisionId,
    );

    expect(snapshot?.snapshot.estimate.activeVariant).toBe("premium");
    expect(snapshot?.snapshot.totals.totalMinor).toBe(1_305_000);
  });
});

describe("the owner's editor action", () => {
  it("switches the variant and refuses after approval", async () => {
    const { estimateId } = await threeVariants();
    const path = "/estimates/" + estimateId;

    const switched = await run(
      editorAction,
      requestFor(path, "POST", {
        intent: "set-variant",
        variant: "premium",
      }),
      { id: estimateId },
    );

    expect(switched.thrown).toBeUndefined();
    expect(statusOf(switched.result)).toBe(200);
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ activeVariant: "premium", totalMinor: 1_305_000 });

    await statusServer.moveEstimateStatus("user-a", estimateId, "send");
    await statusServer.moveEstimateStatus("user-a", estimateId, "approve");

    const blocked = await run(
      editorAction,
      requestFor(path, "POST", {
        intent: "set-variant",
        variant: "standard",
      }),
      { id: estimateId },
    );

    expect(statusOf(blocked.result)).toBe(409);
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ activeVariant: "premium", totalMinor: 1_305_000 });
  });
});
