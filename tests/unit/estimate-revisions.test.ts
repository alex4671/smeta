process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");
type RevisionDomain = typeof import("../../app/lib/estimates/revisions");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let revisions: Revisions;
let domain: RevisionDomain;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: id === "user-a" ? "Ada" : "Bob",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function estimateWithSection(userId = "user-a") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  return { estimateId, sectionId };
}

async function addLine(
  estimateId: string,
  sectionId: string,
  overrides: {
    name?: string;
    quantityMilli?: number;
    unitPriceMinor?: number;
    costPriceMinor?: number;
    clientVisible?: boolean;
  } = {},
) {
  const id = await estimates.addItem("user-a", estimateId, sectionId, {
    name: overrides.name ?? "Поклейка обоев",
    unit: "м²",
    quantityMilli: overrides.quantityMilli ?? 10_000,
    unitPriceMinor: overrides.unitPriceMinor ?? 100_000,
    costPriceMinor: overrides.costPriceMinor ?? 60_000,
    clientVisible: overrides.clientVisible ?? true,
  });

  if (!id) throw new Error("line not added");

  await estimates.saveItem("user-a", estimateId, sectionId, id, {
    name: overrides.name ?? "Поклейка обоев",
    unit: "м²",
    quantityMilli: overrides.quantityMilli ?? 10_000,
    unitPriceMinor: overrides.unitPriceMinor ?? 100_000,
    costPriceMinor: overrides.costPriceMinor ?? 60_000,
    clientVisible: overrides.clientVisible ?? true,
  });

  return id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  revisions = await import("../../app/lib/estimates/revisions.server");
  domain = await import("../../app/lib/estimates/revisions");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("immutable snapshots", () => {
  it("keeps the document, lines, cost, visibility and totals after later edits", async () => {
    const { estimateId, sectionId } = await estimateWithSection();
    const itemId = await addLine(estimateId, sectionId, {
      clientVisible: false,
      costPriceMinor: 60_000,
    });

    const saved = await revisions.createEstimateRevision("user-a", estimateId, {
      label: "Перед отправкой",
    });

    expect(saved).not.toBeNull();
    expect(saved?.revision).toMatchObject({
      number: 1,
      label: "Перед отправкой",
      kind: "manual",
      authorUserId: "user-a",
    });
    expect(saved?.authorName).toBe("Ada");
    expect(saved?.snapshot.totals).toMatchObject({
      totalMinor: 0,
      costMinor: 600_000,
    });
    expect(saved?.snapshot.sections[0]?.items[0]).toMatchObject({
      id: itemId,
      name: "Поклейка обоев",
      quantityMilli: 10_000,
      costPriceMinor: 60_000,
      clientVisible: false,
    });

    // Edit the line, the document and then remove the whole section.
    await estimates.saveItem("user-a", estimateId, sectionId, itemId, {
      name: "Другое название",
      unit: "м²",
      quantityMilli: 99_000,
      unitPriceMinor: 999_000,
    });
    await estimates.updateEstimateMeta("user-a", estimateId, {
      title: "Изменённая смета",
      number: null,
      documentDate: null,
      validUntil: null,
      clientName: null,
      clientPhone: null,
      objectName: null,
      address: null,
      note: null,
    });
    await estimates.deleteSection("user-a", estimateId, sectionId);

    const reread = await revisions.getEstimateRevisionForUser(
      "user-a",
      estimateId,
      saved!.revision.id,
    );

    // The live document is empty now; the version is not.
    expect(reread?.snapshot.estimate.title).toBe("Новая смета");
    expect(reread?.snapshot.sections).toHaveLength(1);
    expect(reread?.snapshot.sections[0]?.items[0]).toMatchObject({
      name: "Поклейка обоев",
      quantityMilli: 10_000,
      clientVisible: false,
    });
    expect(reread?.snapshot.totals.totalMinor).toBe(0);
  });

  it("numbers versions monotonically per estimate", async () => {
    const first = await estimateWithSection();
    const second = await estimateWithSection("user-b");

    expect(
      (await revisions.createEstimateRevision("user-a", first.estimateId))
        ?.revision.number,
    ).toBe(1);
    expect(
      (await revisions.createEstimateRevision("user-a", first.estimateId))
        ?.revision.number,
    ).toBe(2);
    expect(
      (await revisions.createEstimateRevision("user-b", second.estimateId))
        ?.revision.number,
    ).toBe(1);
  });
});

describe("version comparison", () => {
  it("finds added, removed and changed lines and the totals delta", async () => {
    const { estimateId, sectionId } = await estimateWithSection();
    const changedId = await addLine(estimateId, sectionId, {
      name: "Поклейка обоев",
      quantityMilli: 10_000,
      unitPriceMinor: 100_000,
    });
    const removedId = await addLine(estimateId, sectionId, {
      name: "Демонтаж",
      quantityMilli: 1_000,
      unitPriceMinor: 50_000,
    });

    const before = await revisions.createEstimateRevision("user-a", estimateId);
    await estimates.saveItem("user-a", estimateId, sectionId, changedId, {
      name: "Поклейка обоев с подгонкой",
      unit: "м²",
      quantityMilli: 12_500,
      unitPriceMinor: 120_000,
    });
    await estimates.deleteItem("user-a", estimateId, sectionId, removedId);
    await addLine(estimateId, sectionId, {
      name: "Грунтовка",
      quantityMilli: 2_000,
      unitPriceMinor: 30_000,
    });
    const after = await revisions.createEstimateRevision("user-a", estimateId);

    const comparison = await revisions.compareEstimateRevisions(
      "user-a",
      estimateId,
      before!.revision.id,
      after!.revision.id,
    );

    expect(comparison).not.toBeNull();
    expect(comparison?.addedCount).toBe(1);
    expect(comparison?.removedCount).toBe(1);
    expect(comparison?.changedCount).toBe(1);

    const changed = comparison?.lines.find((line) => line.status === "changed");
    expect(changed?.key).toBe(changedId);
    expect(changed?.fields).toEqual(
      expect.arrayContaining(["name", "quantity", "unitPrice"]),
    );

    const removed = comparison?.lines.find((line) => line.status === "removed");
    expect(removed?.key).toBe(removedId);
    expect(removed?.name).toBe("Демонтаж");
    expect(removed?.before?.item.name).toBe("Демонтаж");

    const added = comparison?.lines.find((line) => line.status === "added");
    expect(added?.name).toBe("Грунтовка");
    expect(added?.after?.item.quantityMilli).toBe(2_000);

    // Before: 10 000 × 1 000 + 1 000 × 500 = 10 500 rubles.
    // After: 12 500 × 1 200 + 2 000 × 300 = 15 600 rubles.
    expect(comparison?.totals.before.totalMinor).toBe(1_050_000);
    expect(comparison?.totals.after.totalMinor).toBe(1_560_000);
    expect(comparison?.totals.delta.totalMinor).toBe(510_000);
  });

  it("matches a line by its stable id and reports a section move", async () => {
    const { estimateId, sectionId } = await estimateWithSection();
    const itemId = await addLine(estimateId, sectionId);
    const before = await revisions.createEstimateRevision("user-a", estimateId);

    const otherSection = await estimates.addSection(
      "user-a",
      estimateId,
      "Материалы",
    );

    if (!otherSection) throw new Error("section not created");

    await db
      .update(estimatesSchema.estimateItem)
      .set({ sectionId: otherSection })
      .where(
        (await import("drizzle-orm")).eq(
          estimatesSchema.estimateItem.id,
          itemId,
        ),
      )
      .run();
    const after = await revisions.createEstimateRevision("user-a", estimateId);

    const comparison = await domain.compareRevisionSnapshots(
      before!.snapshot,
      after!.snapshot,
    );
    const moved = comparison.lines.find((line) => line.key === itemId);

    expect(moved?.status).toBe("changed");
    expect(moved?.fields).toEqual(["section"]);
    expect(moved?.before?.sectionTitle).toBe("Работы");
    expect(moved?.after?.sectionTitle).toBe("Материалы");
  });
});

describe("restoring a version", () => {
  it("rewrites the live document and appends a new version without losing history", async () => {
    const { estimateId, sectionId } = await estimateWithSection();
    const firstId = await addLine(estimateId, sectionId, {
      name: "Поклейка обоев",
      quantityMilli: 10_000,
      unitPriceMinor: 100_000,
    });
    const removedId = await addLine(estimateId, sectionId, {
      name: "Демонтаж",
      quantityMilli: 1_000,
      unitPriceMinor: 50_000,
    });

    const first = await revisions.createEstimateRevision("user-a", estimateId, {
      label: "До правки",
    });

    await estimates.saveItem("user-a", estimateId, sectionId, firstId, {
      name: "Поклейка обоев",
      unit: "м²",
      quantityMilli: 50_000,
      unitPriceMinor: 100_000,
    });
    await estimates.deleteItem("user-a", estimateId, sectionId, removedId);
    await addLine(estimateId, sectionId, {
      name: "Новая строка",
      quantityMilli: 1_000,
      unitPriceMinor: 1_000,
    });
    const second = await revisions.createEstimateRevision("user-a", estimateId);

    const restored = await revisions.restoreEstimateRevision(
      "user-a",
      estimateId,
      first!.revision.id,
    );

    expect(restored).not.toBeNull();
    expect(restored?.revision).toMatchObject({
      number: 3,
      kind: "restore",
      label: "Восстановление версии 1",
    });

    const live = await estimates.getEstimateForUser("user-a", estimateId);
    const liveItems = live?.sections.flatMap((section) => section.items) ?? [];

    expect(liveItems.map((item) => item.id)).toEqual([firstId, removedId]);
    expect(liveItems.map((item) => item.name)).toEqual([
      "Поклейка обоев",
      "Демонтаж",
    ]);
    expect(live?.totalMinor).toBe(1_050_000);

    // History is append-only: the two earlier snapshots are untouched.
    const history = await revisions.listEstimateRevisions("user-a", estimateId);
    expect(history?.map((entry) => entry.revision.number)).toEqual([3, 2, 1]);
    expect(
      history?.find((entry) => entry.revision.number === 1)?.snapshot.totals
        .totalMinor,
    ).toBe(1_050_000);
    expect(
      history?.find((entry) => entry.revision.number === 2)?.snapshot.totals
        .totalMinor,
    ).toBe(5_001_000);
    expect(second?.snapshot.totals.totalMinor).toBe(5_001_000);
  });

  it("refuses a foreign or missing estimate and revision", async () => {
    const { estimateId } = await estimateWithSection();
    const version = await revisions.createEstimateRevision(
      "user-a",
      estimateId,
    );

    expect(
      await revisions.createEstimateRevision("user-b", estimateId),
    ).toBeNull();
    expect(
      await revisions.listEstimateRevisions("user-b", estimateId),
    ).toBeNull();
    expect(
      await revisions.getEstimateRevisionForUser(
        "user-b",
        estimateId,
        version!.revision.id,
      ),
    ).toBeNull();
    expect(
      await revisions.restoreEstimateRevision(
        "user-b",
        estimateId,
        version!.revision.id,
      ),
    ).toBeNull();
    expect(
      await revisions.restoreEstimateRevision("user-a", estimateId, "missing"),
    ).toBeNull();
  });

  it("keeps the snapshot after the estimate itself is hard-deleted", async () => {
    const { estimateId } = await estimateWithSection();
    const version = await revisions.createEstimateRevision(
      "user-a",
      estimateId,
    );

    await estimates.deleteEstimate("user-a", estimateId);

    const byId = await revisions.getEstimateRevisionByIdForUser(
      "user-a",
      version!.revision.id,
    );

    expect(byId?.snapshot.estimate.title).toBe("Новая смета");
    expect(
      await revisions.getEstimateRevisionByIdForUser(
        "user-b",
        version!.revision.id,
      ),
    ).toBeNull();
  });
});
