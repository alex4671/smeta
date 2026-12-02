process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  accountPhases,
  deletionPhase,
  passwordPhase,
} from "../../app/lib/auth/account-phase";
import { prepareAccountDeletion } from "../../app/lib/billing/subscription.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let billingSchema: typeof import("../../app/lib/db/billing-schema");

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedUser(userId: string) {
  await db.insert(schema.user).values({
    id: userId,
    name: "Ada",
    email: userId + "@example.com",
    emailVerified: false,
  });
}

async function seedSubscription(
  userId: string,
  overrides: Partial<typeof billingSchema.subscription.$inferInsert>,
) {
  const now = new Date();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId: "pro-monthly",
    status: "active" as const,
    amountMinor: 49_000,
    currency: "RUB",
    interval: "month" as const,
    intervalMonths: 1,
    currentPeriodStart: new Date(now.getTime() - 10 * DAY_MS),
    currentPeriodEnd: new Date(now.getTime() + 20 * DAY_MS),
    periodIndex: 0,
    cancelAtPeriodEnd: false,
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
    consentId: null,
    retryCount: 0,
    nextRetryAt: null,
    lastFailureReason: null,
    renewalClaimedAt: null,
    isTest: false,
    canceledAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(billingSchema.refund);
  await db.delete(billingSchema.consent);
  await db.delete(billingSchema.payment);
  await db.delete(billingSchema.subscription);
  await db.delete(billingSchema.billingEvent);
  await db.delete(schema.user);
});

describe("account phases", () => {
  const credentials: Array<{
    hasPassword: boolean | null;
    phase: "none" | "change" | "set";
  }> = [
    { hasPassword: null, phase: "none" },
    { hasPassword: false, phase: "set" },
    { hasPassword: true, phase: "change" },
  ];

  const billing: Array<{
    name: string;
    hasProAccess: boolean;
    hasSubscription: boolean;
    phase: "blocked" | "cleanup" | "delete";
  }> = [
    {
      name: "an entitled subscription",
      hasProAccess: true,
      hasSubscription: true,
      phase: "blocked",
    },
    {
      name: "a subscription that grants nothing",
      hasProAccess: false,
      hasSubscription: true,
      phase: "cleanup",
    },
    {
      name: "no subscription at all",
      hasProAccess: false,
      hasSubscription: false,
      phase: "delete",
    },
  ];

  it("renders the password action from the credential state", () => {
    expect(
      credentials.map((entry) => passwordPhase(entry.hasPassword)),
    ).toEqual(credentials.map((entry) => ({ phase: entry.phase })));
  });

  // The 3x3 matrix: every credential state against every deletion state.
  for (const credential of credentials) {
    for (const billingCase of billing) {
      it(
        "renders " +
          credential.phase +
          " password and " +
          billingCase.phase +
          " deletion for " +
          billingCase.name,
        () => {
          expect(
            accountPhases({
              hasPassword: credential.hasPassword,
              hasProAccess: billingCase.hasProAccess,
              hasSubscription: billingCase.hasSubscription,
            }),
          ).toEqual({
            password: { phase: credential.phase },
            deletion: { phase: billingCase.phase },
          });
        },
      );
    }
  }

  it("blocks deletion for an entitled subscription even without a stored row flag", () => {
    expect(
      deletionPhase({ hasProAccess: true, hasSubscription: false }),
    ).toEqual({ phase: "blocked" });
  });

  const cases: Array<{
    name: string;
    seed: (userId: string) => Promise<void>;
    phase: "blocked" | "cleanup" | "delete";
  }> = [
    {
      name: "a free account",
      seed: async () => {},
      phase: "delete",
    },
    {
      name: "an active subscription",
      seed: (userId) => seedSubscription(userId, {}),
      phase: "blocked",
    },
    {
      name: "a past-due subscription inside dunning",
      seed: (userId) =>
        seedSubscription(userId, {
          status: "past_due",
          currentPeriodStart: new Date(Date.now() - 31 * DAY_MS),
          currentPeriodEnd: new Date(Date.now() - 1 * DAY_MS),
          retryCount: 1,
          paymentMethodId: null,
          cardLast4: null,
          cardBrand: null,
          cardExpiryMonth: null,
          cardExpiryYear: null,
        }),
      phase: "blocked",
    },
    {
      name: "a canceled subscription",
      seed: (userId) =>
        seedSubscription(userId, {
          status: "canceled",
          currentPeriodStart: new Date(Date.now() - 40 * DAY_MS),
          currentPeriodEnd: new Date(Date.now() - 10 * DAY_MS),
          cancelAtPeriodEnd: true,
          canceledAt: new Date(Date.now() - 10 * DAY_MS),
        }),
      phase: "cleanup",
    },
  ];

  for (const entry of cases) {
    it("agrees with prepareAccountDeletion for " + entry.name, async () => {
      const { getBillingState } =
        await import("../../app/lib/billing/subscription.server");
      const userId = randomUUID();
      const now = new Date();

      await seedUser(userId);
      await entry.seed(userId);

      const billingState = await getBillingState(userId, now);
      const phases = accountPhases({
        hasPassword: false,
        hasProAccess: billingState.hasProAccess,
        hasSubscription: billingState.status !== "free",
      });
      const deletion = await prepareAccountDeletion(userId, now);

      expect(phases.deletion).toEqual({ phase: entry.phase });
      expect(phases.deletion.phase === "blocked").toBe(!deletion.allowed);
    });
  }
});
