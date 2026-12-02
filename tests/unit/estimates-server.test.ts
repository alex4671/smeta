process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type Schema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");

let db: Db;
let schema: Schema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;

async function seedUser(id: string) {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedSection(estimateId: string): Promise<string> {
  const sectionId = randomUUID();

  await db.insert(estimatesSchema.estimateSection).values({
    id: sectionId,
    estimateId,
    title: "Работы",
    position: 0,
  });

  return sectionId;
}

async function seedLine(
  sectionId: string,
  quantityMilli: number,
  unitPriceMinor: number,
  position = 0,
) {
  await db.insert(estimatesSchema.estimateItem).values({
    id: randomUUID(),
    sectionId,
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli,
    unitPriceMinor,
    position,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(schema.user);
});

describe("estimate ownership", () => {
  it("lists only the signed-in user's estimates", async () => {
    await seedUser("user-a");
    await seedUser("user-b");

    const ownId = await estimates.createEstimate("user-a");
    const foreignId = await estimates.createEstimate("user-b");

    expect(await estimates.listEstimates("user-a")).toMatchObject([
      { id: ownId, title: "Новая смета", totalMinor: 0 },
    ]);
    expect(await estimates.getEstimateForUser("user-a", foreignId)).toBeNull();
    expect(await estimates.deleteEstimate("user-a", foreignId)).toBe(false);
    expect(await estimates.listEstimates("user-b")).toMatchObject([
      { id: foreignId },
    ]);
  });

  it("reports an unknown estimate as missing, not forbidden", async () => {
    await seedUser("user-a");

    expect(
      await estimates.getEstimateForUser("user-a", "missing-estimate"),
    ).toBeNull();
    expect(await estimates.deleteEstimate("user-a", "missing-estimate")).toBe(
      false,
    );
  });

  it("cascades sections and lines when the owner deletes the estimate", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const sectionId = await seedSection(estimateId);
    await seedLine(sectionId, 12_500, 10_000);

    expect(await estimates.deleteEstimate("user-a", estimateId)).toBe(true);

    const sections = await db.select().from(estimatesSchema.estimateSection);
    const items = await db.select().from(estimatesSchema.estimateItem);

    expect(sections).toEqual([]);
    expect(items).toEqual([]);
  });
});

describe("estimate totals", () => {
  it("computes line, section and document totals from stored rows", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const sectionId = await seedSection(estimateId);
    await seedLine(sectionId, 12_500, 10_000);
    await seedLine(sectionId, 2_000, 4_999, 1);

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail?.totalMinor).toBe(134_998);
    expect(detail?.sections[0]?.totalMinor).toBe(134_998);
    expect(detail?.sections[0]?.items.map((item) => item.totalMinor)).toEqual([
      125_000, 9_998,
    ]);
    expect((await estimates.listEstimates("user-a"))[0]?.totalMinor).toBe(
      134_998,
    );
  });
});
