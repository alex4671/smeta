process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../app/lib/auth/session.server", () => ({
  optionalSession: async () => null,
}));

import { loader as landingLoader } from "../../app/routes/_index";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type BrandSchema = typeof import("../../app/lib/db/brand-schema");
type BrigadeSchema = typeof import("../../app/lib/db/brigade-schema");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let brandSchema: BrandSchema;
let brigadeSchema: BrigadeSchema;

const DAY_MS = 24 * 60 * 60 * 1000;
type RouteHandler = (args: unknown) => Promise<unknown>;
const landingRun = landingLoader as unknown as RouteHandler;

async function seedBusinessUser(id: string) {
  const now = Date.now();

  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId: id,
    planId: "business-monthly",
    status: "active",
    amountMinor: 699_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now - 10 * DAY_MS),
    currentPeriodEnd: new Date(now + 20 * DAY_MS),
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
  });
  await db.insert(brandSchema.brandSettings).values({
    id: randomUUID(),
    userId: id,
    brandName: "СтройМастер",
    accentColor: "#c2410c",
    customDomain: "master.ru",
    domainToken: "smeta-verify-0123456789abcdef0123456789abcdef",
    domainVerifiedAt: new Date(),
  });
  await db.insert(brigadeSchema.brigadePage).values({
    id: randomUUID(),
    userId: id,
    slug: "remont-kuhni",
    enabled: true,
  });
}

async function run(url: string, host: string) {
  try {
    return {
      result: await landingRun({
        request: new Request(url, { headers: { host } }),
        params: {},
        context: {},
      }),
    };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  brandSchema = await import("../../app/lib/db/brand-schema");
  brigadeSchema = await import("../../app/lib/db/brigade-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(brigadeSchema.brigadePage);
  await db.delete(brandSchema.brandSettings);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
});

afterAll(() => {
  vi.restoreAllMocks();
});

describe("custom-domain Host routing", () => {
  it("redirects the root of a verified domain to the public brigade page", async () => {
    await seedBusinessUser("user-a");

    const response = await run("http://master.ru/", "master.ru");

    expect(response.thrown).toBeInstanceOf(Response);
    expect(response.thrown?.status).toBe(302);
    expect(response.thrown?.headers.get("location")).toBe("/b/remont-kuhni");
  });

  it("also routes the www spelling", async () => {
    await seedBusinessUser("user-a");

    const response = await run("http://www.master.ru/", "www.master.ru");

    expect(response.thrown?.headers.get("location")).toBe("/b/remont-kuhni");
  });

  it("leaves an unknown host on the marketing page", async () => {
    await seedBusinessUser("user-a");

    const response = await run("http://other.ru/", "other.ru");

    expect(response.thrown).toBeUndefined();
    expect(response.result).toMatchObject({ signedIn: false });
  });
});
