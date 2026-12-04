process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { seedProPlan } from "./plan-fixture";

import {
  action as shareAction,
  loader as shareLoader,
} from "../../app/routes/s.$token";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");
type Approvals = typeof import("../../app/lib/estimates/approval.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let notificationsSchema: NotificationsSchema;
let estimates: Estimates;
let statusServer: StatusServer;
let approvals: Approvals;
let share: Share;

const IP = "203.0.113.55";

type RouteHandler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.append(name, value);
  }

  return data;
}

function requestFor(
  token: string,
  method: "GET" | "POST",
  fields: Record<string, string> = {},
  options: { origin?: string | null; ip?: string } = {},
): Request {
  const headers = new Headers({
    "x-forwarded-for": options.ip ?? IP,
    "user-agent": "Mozilla/5.0 Route Test",
  });
  const origin =
    options.origin === undefined ? "http://localhost" : options.origin;

  if (origin !== null) headers.set("origin", origin);

  const init: RequestInit = { method, headers };

  if (method === "POST") init.body = form(fields);

  return new Request("http://localhost/s/" + token, init);
}

async function run(
  handler: unknown,
  request: Request,
  token: string,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    return {
      result: await (handler as RouteHandler)({
        request,
        params: { token },
        context: {},
      }),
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

function validFields(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    intent: "approve",
    name: "Иван Петров",
    phone: "+7 900 111-22-33",
    email: "",
    comment: "Готов начать в понедельник.",
    consent: "yes",
    ...overrides,
  };
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function sharedEstimate(): Promise<{
  estimateId: string;
  token: string;
}> {
  const estimateId = await estimates.createEstimate("user-a");
  const sectionId = await estimates.addSection("user-a", estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await estimates.addItem("user-a", estimateId, sectionId, {
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli: 10_000,
    unitPriceMinor: 100_000,
  });
  await statusServer.moveEstimateStatus("user-a", estimateId, "send");

  const issued = await share.issueShareLink("user-a", estimateId);

  if (!issued) throw new Error("link not issued");

  return { estimateId, token: issued.token };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");
  approvals = await import("../../app/lib/estimates/approval.server");
  share = await import("../../app/lib/estimates/share-token.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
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

describe("public approval action", () => {
  it("approves from the public link and records name, ip and user agent", async () => {
    const { estimateId, token } = await sharedEstimate();
    const response = await run(
      shareAction,
      requestFor(token, "POST", validFields()),
      token,
    );

    expect(response.thrown).toBeUndefined();
    expect(statusOf(response.result)).toBe(200);
    expect(dataOf(response.result)).toMatchObject({
      ok: "Смета согласована.",
      emailed: false,
    });

    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ status: "approved" });

    const rows = await approvals.listEstimateApprovals("user-a", estimateId);

    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toMatchObject({
      kind: "approved",
      name: "Иван Петров",
      phone: "+7 900 111-22-33",
      comment: "Готов начать в понедельник.",
      ipAddress: IP,
      userAgent: "Mozilla/5.0 Route Test",
    });
    expect(rows?.[0]?.revisionNumber).toBe(1);
  });

  it("is idempotent on a repeated approval", async () => {
    const { estimateId, token } = await sharedEstimate();

    await run(shareAction, requestFor(token, "POST", validFields()), token);
    const second = await run(
      shareAction,
      requestFor(token, "POST", validFields()),
      token,
    );

    expect(dataOf(second.result)).toMatchObject({
      ok: "Смета уже согласована.",
    });
    expect(
      await approvals.listEstimateApprovals("user-a", estimateId),
    ).toHaveLength(1);
  });

  it("requires a rejection reason and moves the status when given", async () => {
    const { estimateId, token } = await sharedEstimate();

    const empty = await run(
      shareAction,
      requestFor(token, "POST", validFields({ intent: "reject", comment: "" })),
      token,
    );

    expect(statusOf(empty.result)).toBe(400);
    expect(dataOf(empty.result).error).toBe("Укажите причину отклонения.");

    const rejected = await run(
      shareAction,
      requestFor(
        token,
        "POST",
        validFields({ intent: "reject", comment: "Не подходит срок" }),
      ),
      token,
    );

    expect(statusOf(rejected.result)).toBe(200);
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({
      status: "rejected",
      rejectionReason: "Не подходит срок",
    });
  });

  it("stores a question without changing the status", async () => {
    const { estimateId, token } = await sharedEstimate();
    const response = await run(
      shareAction,
      requestFor(
        token,
        "POST",
        validFields({ intent: "question", comment: "Можно скидку?" }),
      ),
      token,
    );

    expect(statusOf(response.result)).toBe(200);
    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ status: "sent" });

    const rows = await approvals.listEstimateApprovals("user-a", estimateId);

    expect(rows?.[0]).toMatchObject({
      kind: "question",
      comment: "Можно скидку?",
    });
  });

  it("answers 404 for an unknown, revoked or expired link", async () => {
    const { estimateId, token } = await sharedEstimate();

    expect(
      (
        await run(
          shareAction,
          requestFor("a".repeat(43), "POST", validFields()),
          "a".repeat(43),
        )
      ).thrown?.status,
    ).toBe(404);

    await share.revokeShareLink("user-a", estimateId);

    expect(
      (await run(shareAction, requestFor(token, "POST", validFields()), token))
        .thrown?.status,
    ).toBe(404);

    const expired = await share.issueShareLink("user-a", estimateId, {
      expiresAt: new Date(Date.now() - 1_000),
    });

    expect(
      (
        await run(
          shareAction,
          requestFor(expired!.token, "POST", validFields()),
          expired!.token,
        )
      ).thrown?.status,
    ).toBe(404);
  });

  it("refuses a cross-site post and a non-POST method", async () => {
    const { token } = await sharedEstimate();
    const crossSite = await run(
      shareAction,
      requestFor(token, "POST", validFields(), {
        origin: "https://evil.example",
      }),
      token,
    );

    expect((crossSite.result as Response).status).toBe(403);

    const get = await run(
      shareAction,
      requestFor(token, "GET", {}, { origin: null }),
      token,
    );

    expect((get.result as Response).status).toBe(405);
  });

  it("rate limits one address and token after ten submissions", async () => {
    const { token } = await sharedEstimate();

    for (let index = 0; index < 10; index += 1) {
      const response = await run(
        shareAction,
        requestFor(token, "POST", validFields({ intent: "unknown" })),
        token,
      );

      expect(statusOf(response.result)).toBe(400);
    }

    const blocked = await run(
      shareAction,
      requestFor(token, "POST", validFields()),
      token,
    );

    expect(blocked.thrown?.status).toBe(429);
    expect(blocked.thrown?.headers.get("retry-after")).toBeTruthy();
  });
});

describe("public share loader", () => {
  it("records the first open and notifies the owner once", async () => {
    const { estimateId, token } = await sharedEstimate();

    await run(shareLoader, requestFor(token, "GET"), token);
    await run(shareLoader, requestFor(token, "GET"), token);

    expect(
      await estimates.getEstimateForUser("user-a", estimateId),
    ).toMatchObject({ status: "viewed" });

    const events = await db
      .select()
      .from(notificationsSchema.notificationEvent);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ eventType: "estimate.viewed" });
  });

  it("renders the recorded approval on the page", async () => {
    const { token } = await sharedEstimate();

    await run(shareAction, requestFor(token, "POST", validFields()), token);

    const page = await run(shareLoader, requestFor(token, "GET"), token);
    const loaderData = page.result as {
      status: string;
      approval: { approvedAtLabel: string; revisionNumber: number } | null;
      canDecide: boolean;
    };

    expect(loaderData.status).toBe("approved");
    expect(loaderData.approval).toMatchObject({ revisionNumber: 1 });
    expect(loaderData.approval?.approvedAtLabel).toMatch(
      /^\d{2}\.\d{2}\.\d{4}$/,
    );
    expect(loaderData.canDecide).toBe(false);
  });
});
