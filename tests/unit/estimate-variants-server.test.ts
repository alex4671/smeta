process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Variants = typeof import("../../app/lib/estimates/variants.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");
type RevisionDomain = typeof import("../../app/lib/estimates/revisions");
type StatusServer = typeof import("../../app/lib/estimates/status.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");
type Packages = typeof import("../../app/lib/price-list/packages.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let variants: Variants;
let revisions: Revisions;
let revisionDomain: RevisionDomain;
let statusServer: StatusServer;
let priceItems: PriceItems;
let packages: Packages;

async function seedUser(id = "user-a") {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function estimateWithSection() {
  const estimateId = await estimates.createEstimate("user-a");
  const sectionId = await estimates.addSection("user-a", estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  return { estimateId, sectionId };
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

  return id;
}

async function threeVariants() {
  const { estimateId, sectionId } = await estimateWithSection();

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

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  variants = await import("../../app/lib/estimates/variants.server");
  revisions = await import("../../app/lib/estimates/revisions.server");
  revisionDomain = await import("../../app/lib/estimates/revisions");
  statusServer = await import("../../app/lib/estimates/status.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");
  packages = await import("../../app/lib/price-list/packages.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  const priceSchema = await import("../../app/lib/db/price-list-schema");

  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(priceSchema.pricePackageItem);
  await db.delete(priceSchema.pricePackage);
  await db.delete(priceSchema.workMaterial);
  await db.delete(priceSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser();
});

describe("switching the active variant", () => {
  it("recomputes the offer from the same lines and keeps works common", async () => {
    const { estimateId } = await threeVariants();
    const before = await estimates.getEstimateForUser("user-a", estimateId);

    expect(before?.activeVariant).toBe("standard");
    expect(before?.subtotalMinor).toBe(1_105_000);
    expect(before?.sections[0]?.items).toHaveLength(5);
    expect(
      before?.sections[0]?.items.filter((item) => item.includedInVariant),
    ).toHaveLength(3);

    expect(
      await variants.setEstimateVariant("user-a", estimateId, "comfort"),
    ).toEqual({ ok: true, variant: "comfort", changed: true });

    const comfort = await estimates.getEstimateForUser("user-a", estimateId);

    expect(comfort?.activeVariant).toBe("comfort");
    expect(comfort?.subtotalMinor).toBe(1_205_000);
    expect(comfort?.totalMinor).toBe(1_205_000);
    expect(comfort?.sections[0]?.items).toHaveLength(5);
    expect(
      comfort?.sections[0]?.items.filter((item) => item.includedInVariant),
    ).toHaveLength(3);
    expect(
      comfort?.sections[0]?.items.find((item) => item.name === "Плитка комфорт")
        ?.includedInVariant,
    ).toBe(true);
    expect(
      comfort?.sections[0]?.items.find((item) => item.name === "Плитка премиум")
        ?.includedInVariant,
    ).toBe(false);
  });

  it("is idempotent and reports no change for the current variant", async () => {
    const { estimateId } = await threeVariants();

    await variants.setEstimateVariant("user-a", estimateId, "premium");
    const second = await variants.setEstimateVariant(
      "user-a",
      estimateId,
      "premium",
    );

    expect(second).toEqual({
      ok: true,
      variant: "premium",
      changed: false,
    });
    expect(
      (await estimates.getEstimateForUser("user-a", estimateId))?.totalMinor,
    ).toBe(1_305_000);
  });

  it("keeps the list total equal to the active offer", async () => {
    const { estimateId } = await threeVariants();

    const standard = (await estimates.listEstimates("user-a")).find(
      (entry) => entry.id === estimateId,
    );

    expect(standard?.totalMinor).toBe(1_105_000);

    await variants.setEstimateVariant("user-a", estimateId, "premium");

    const premium = (await estimates.listEstimates("user-a")).find(
      (entry) => entry.id === estimateId,
    );

    expect(premium?.totalMinor).toBe(1_305_000);
  });

  it("answers not found for a foreign estimate", async () => {
    const { estimateId } = await threeVariants();

    await seedUser("user-b");

    expect(
      await variants.setEstimateVariant("user-b", estimateId, "premium"),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  it("freezes the variant after approval", async () => {
    const { estimateId } = await threeVariants();

    await variants.setEstimateVariant("user-a", estimateId, "comfort");
    await statusServer.moveEstimateStatus("user-a", estimateId, "send");
    await statusServer.moveEstimateStatus("user-a", estimateId, "approve");

    expect(
      await variants.setEstimateVariant("user-a", estimateId, "premium"),
    ).toEqual({ ok: false, reason: "locked" });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail).toMatchObject({
      status: "approved",
      activeVariant: "comfort",
      totalMinor: 1_205_000,
    });
  });

  it("keeps the line's own snapshot when the catalogue price changes", async () => {
    const material = await priceItems.createPriceItem("user-a", {
      kind: "material",
      name: "Керамогранит",
      unit: "м²",
      priceMinor: 90_000,
      costMinor: 50_000,
      category: "",
      sku: null,
      supplier: null,
    });

    if (!material.ok) throw new Error("material not created");

    const { estimateId, sectionId } = await estimateWithSection();
    const lineId = await estimates.insertPriceItemLine(
      "user-a",
      estimateId,
      sectionId,
      material.id,
    );

    if (!lineId) throw new Error("line not inserted");

    await estimates.saveItem("user-a", estimateId, sectionId, lineId, {
      name: "Керамогранит",
      unit: "м²",
      quantityMilli: 1_000,
      unitPriceMinor: 90_000,
      costPriceMinor: 50_000,
      variantGroup: "premium",
      clientVisible: true,
    });

    await priceItems.updatePriceItem("user-a", material.id, {
      kind: "material",
      name: "Керамогранит",
      unit: "м²",
      priceMinor: 500_000,
      costMinor: 400_000,
      category: "",
      sku: null,
      supplier: null,
    });
    await variants.setEstimateVariant("user-a", estimateId, "premium");

    const detail = await estimates.getEstimateForUser("user-a", estimateId);
    const line = detail?.sections[0]?.items[0];

    expect(line).toMatchObject({
      unitPriceMinor: 90_000,
      costPriceMinor: 50_000,
      variantGroup: "premium",
      includedInVariant: true,
    });
    expect(detail?.totalMinor).toBe(90_000);
  });
});

describe("variants in revisions", () => {
  it("captures the active variant and line groups and restores both", async () => {
    const { estimateId } = await threeVariants();

    await variants.setEstimateVariant("user-a", estimateId, "comfort");
    const saved = await revisions.createEstimateRevision("user-a", estimateId);

    expect(saved?.snapshot.estimate.activeVariant).toBe("comfort");
    expect(
      saved?.snapshot.sections[0]?.items.find(
        (item) => item.name === "Плитка премиум",
      )?.variantGroup,
    ).toBe("premium");

    await variants.setEstimateVariant("user-a", estimateId, "standard");
    await estimates.deleteItem(
      "user-a",
      estimateId,
      saved!.snapshot.sections[0]!.id,
      saved!.snapshot.sections[0]!.items[0]!.id,
    );

    await revisions.restoreEstimateRevision(
      "user-a",
      estimateId,
      saved!.revision.id,
    );

    const restored = await estimates.getEstimateForUser("user-a", estimateId);

    expect(restored?.activeVariant).toBe("comfort");
    expect(restored?.totalMinor).toBe(1_205_000);
    expect(
      restored?.sections[0]?.items.find(
        (item) => item.name === "Плитка премиум",
      )?.variantGroup,
    ).toBe("premium");
  });

  it("keeps an old snapshot without variant fields readable", async () => {
    const { estimateId } = await threeVariants();
    const saved = await revisions.createEstimateRevision("user-a", estimateId);
    const legacy = {
      ...saved!.snapshot,
      estimate: {
        ...saved!.snapshot.estimate,
        activeVariant: undefined,
      },
      sections: saved!.snapshot.sections.map((section) => ({
        ...section,
        items: section.items.map((item) => ({
          ...item,
          variantGroup: undefined,
        })),
      })),
    };
    const parsed = revisionDomain.parseRevisionSnapshot(legacy);

    expect(parsed?.estimate.activeVariant).toBe("standard");
    expect(parsed?.sections[0]?.items[0]?.variantGroup).toBeNull();
  });
});

describe("variants in work packages", () => {
  it("saves the groups with the package and keeps them on insertion", async () => {
    const { estimateId, sectionId } = await threeVariants();
    const packageId = await packages.createPricePackageFromSection(
      "user-a",
      estimateId,
      sectionId,
      "Три варианта",
    );

    if (!packageId) throw new Error("package not created");

    const saved = await packages.getPricePackageForUser("user-a", packageId);

    expect(saved?.items.map((item) => item.variantGroup)).toEqual([
      null,
      null,
      "standard",
      "comfort",
      "premium",
    ]);

    const target = await estimateWithSection();
    const inserted = await packages.insertPricePackage(
      "user-a",
      target.estimateId,
      packageId,
      { sectionId: target.sectionId },
    );

    expect(inserted?.ok).toBe(true);

    const detail = await estimates.getEstimateForUser(
      "user-a",
      target.estimateId,
    );

    expect(detail?.sections[0]?.items.map((item) => item.variantGroup)).toEqual(
      [null, null, "standard", "comfort", "premium"],
    );
    expect(detail?.totalMinor).toBe(1_105_000);
  });
});
