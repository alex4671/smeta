process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ESTIMATE_TEMPLATES } from "../../app/lib/estimates/templates";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Access = typeof import("../../app/lib/estimates/estimate-access.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let access: Access;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  access = await import("../../app/lib/estimates/estimate-access.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
});

describe("creating an estimate from a template", () => {
  it("copies the sections and lines and names the estimate after it", async () => {
    await seedUser("user-a");
    const template = ESTIMATE_TEMPLATES[0]!;

    const estimateId = await estimates.createEstimateFromTemplate(
      "user-a",
      template.id,
    );

    expect(estimateId).not.toBeNull();

    const detail = await estimates.getEstimateForUser("user-a", estimateId!);

    expect(detail?.title).toBe(template.title);
    expect(detail?.sections.map((section) => section.title)).toEqual(
      template.sections.map((section) => section.title),
    );

    detail?.sections.forEach((section, sectionIndex) => {
      const expected = template.sections[sectionIndex]!;

      expect(
        section.items.map((item) => ({
          name: item.name,
          unit: item.unit,
          quantityMilli: item.quantityMilli,
          unitPriceMinor: item.unitPriceMinor,
        })),
      ).toEqual(
        expected.items.map((item) => ({
          name: item.name,
          unit: item.unit,
          quantityMilli: item.quantityMilli,
          unitPriceMinor: item.unitPriceMinor,
        })),
      );
    });

    const firstItem = detail?.sections[0]?.items[0];
    expect(firstItem?.totalMinor).toBe(
      (firstItem!.quantityMilli * firstItem!.unitPriceMinor) / 1000,
    );
    expect(detail?.totalMinor).toBeGreaterThan(0);
  });

  it("copies the rows, so editing the estimate leaves the template intact", async () => {
    await seedUser("user-a");
    const template = ESTIMATE_TEMPLATES[1]!;

    const firstId = (await estimates.createEstimateFromTemplate(
      "user-a",
      template.id,
    ))!;

    await estimates.renameSection(
      "user-a",
      firstId,
      (await estimates.getEstimateForUser("user-a", firstId))!.sections[0]!.id,
      "Раздел после правки",
    );

    const secondId = (await estimates.createEstimateFromTemplate(
      "user-a",
      template.id,
    ))!;
    const second = await estimates.getEstimateForUser("user-a", secondId);

    expect(second?.sections[0]?.title).toBe(template.sections[0]!.title);
    expect(template.sections[0]!.title).not.toBe("Раздел после правки");
  });

  it("answers null for an unknown template and creates nothing", async () => {
    await seedUser("user-a");

    expect(
      await estimates.createEstimateFromTemplate("user-a", "missing"),
    ).toBe(null);
    expect(await estimates.listEstimates("user-a")).toEqual([]);
  });

  it("refuses the fourth free estimate before writing template rows", async () => {
    await seedUser("user-a");

    for (let index = 0; index < 3; index += 1) {
      await estimates.createEstimate("user-a");
    }

    await expect(
      estimates.createEstimateFromTemplate("user-a", ESTIMATE_TEMPLATES[0]!.id),
    ).rejects.toBeInstanceOf(access.EstimateLimitError);

    expect(await estimates.listEstimates("user-a")).toHaveLength(3);
    expect(await db.select().from(estimatesSchema.estimateSection)).toEqual([]);
    expect(await db.select().from(estimatesSchema.estimateItem)).toEqual([]);
  });

  it("serialises concurrent template creates at the last free slot", async () => {
    await seedUser("user-a");
    await estimates.createEstimate("user-a");
    await estimates.createEstimate("user-a");

    const results = await Promise.allSettled([
      estimates.createEstimateFromTemplate("user-a", ESTIMATE_TEMPLATES[0]!.id),
      estimates.createEstimateFromTemplate("user-a", ESTIMATE_TEMPLATES[1]!.id),
    ]);

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    expect(await estimates.listEstimates("user-a")).toHaveLength(3);
  });

  it("allows a third free estimate from a template", async () => {
    await seedUser("user-a");

    await estimates.createEstimate("user-a");
    await estimates.createEstimate("user-a");

    await expect(
      estimates.createEstimateFromTemplate("user-a", ESTIMATE_TEMPLATES[2]!.id),
    ).resolves.toEqual(expect.any(String));
    expect(await estimates.listEstimates("user-a")).toHaveLength(3);
  });
});
