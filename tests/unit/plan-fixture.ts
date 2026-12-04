import { randomUUID } from "node:crypto";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Give a route-test user the plan that owns the paid writes. The unit route
 * tests exercise the real action, so they need the same subscription row an
 * owner would have; the capability map itself is covered by the entitlement
 * unit suite. Replacing an existing row keeps beforeEach independent.
 */
export async function seedProPlan(
  db: Db,
  userId: string,
  planId = "pro-monthly",
): Promise<void> {
  const { subscription } = await import("../../app/lib/db/billing-schema");
  const { eq } = await import("drizzle-orm");
  const now = Date.now();

  await db.delete(subscription).where(eq(subscription.userId, userId));
  await db.insert(subscription).values({
    id: randomUUID(),
    userId,
    planId,
    status: "active",
    amountMinor: 149_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now - 10 * DAY_MS),
    currentPeriodEnd: new Date(now + 20 * DAY_MS),
    paymentMethodId: "method-unit",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
  });
}
