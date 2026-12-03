process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const viewer = vi.hoisted(() => ({
  current: {
    id: "owner",
    email: "owner@example.com",
    name: "Owner",
  },
}));

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => viewer.current,
}));

import { loader } from "../../app/routes/_app.analytics";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type Schema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type AnalyticsSchema = typeof import("../../app/lib/db/analytics-schema");
type PaymentsSchema = typeof import("../../app/lib/db/payments-schema");

let db: Db;
let schema: Schema;
let estimatesSchema: EstimatesSchema;
let analyticsSchema: AnalyticsSchema;
let paymentsSchema: PaymentsSchema;

type LoadedStage = { key: string; count: number };
type LoadedPage = {
  period: string;
  empty: boolean;
  noEstimates: boolean;
  funnel: LoadedStage[];
  business: { freeToPaid: { label: string } };
};

async function load(url = "/analytics"): Promise<LoadedPage> {
  return (await loader({
    request: new Request("http://localhost" + url),
    params: {},
    context: {},
  } as never)) as unknown as LoadedPage;
}

async function thrownStatus(url = "/analytics"): Promise<number | null> {
  try {
    await load(url);

    return null;
  } catch (error) {
    if (error instanceof Response) return error.status;

    throw error;
  }
}

async function seedUser(
  id: string,
  email = id + "@example.com",
): Promise<void> {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email,
    emailVerified: false,
  });
}

async function seedEstimate(
  id: string,
  userId: string,
  input: {
    status?: string;
    sentAt?: Date | null;
    viewedAt?: Date | null;
    approvedAt?: Date | null;
    paid?: boolean;
  } = {},
): Promise<void> {
  const now = new Date();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId,
    title: "Смета " + id,
    status: input.status ?? "draft",
    sentAt: input.sentAt ?? null,
    viewedAt: input.viewedAt ?? null,
    approvedAt: input.approvedAt ?? null,
    createdAt: now,
    updatedAt: now,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  analyticsSchema = await import("../../app/lib/db/analytics-schema");
  paymentsSchema = await import("../../app/lib/db/payments-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  process.env.ANALYTICS_OWNER_EMAILS = "owner@example.com";
  viewer.current = {
    id: "owner",
    email: "owner@example.com",
    name: "Owner",
  };

  await db.delete(analyticsSchema.productEvent);
  await db.delete(paymentsSchema.estimatePayment);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(schema.user);
});

describe("internal analytics access", () => {
  it("answers 404 to a signed-in non-owner", async () => {
    await seedUser("guest", "guest@example.com");
    viewer.current = {
      id: "guest",
      email: "guest@example.com",
      name: "Guest",
    };

    expect(await thrownStatus()).toBe(404);
  });

  it("answers 404 when the deployment has no allowlist", async () => {
    await seedUser("owner", "owner@example.com");
    delete process.env.ANALYTICS_OWNER_EMAILS;

    expect(await thrownStatus()).toBe(404);
  });

  it("lets the owner open the page and keeps the default period", async () => {
    const page = await load();

    expect(page.period).toBe("30d");
    expect(page.empty).toBe(true);
    expect(page.funnel.map((stage) => stage.count)).toEqual([0, 0, 0, 0, 0]);
    expect(page.business.freeToPaid.label).toBe("—");
  });

  it("counts seeded events and switches to all time", async () => {
    await seedUser("owner", "owner@example.com");
    await seedEstimate("e-1", "owner", {
      status: "approved",
      sentAt: new Date(),
      viewedAt: new Date(),
      approvedAt: new Date(),
    });

    const recent = await load("/analytics?period=30d");
    const all = await load("/analytics?period=all");

    expect(recent.funnel.map((stage) => stage.count)).toEqual([1, 1, 1, 1, 0]);
    expect(all.period).toBe("all");
    expect(all.noEstimates).toBe(false);
  });
});
