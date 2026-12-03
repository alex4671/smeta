process.env.DATABASE_URL = ":memory:";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ActsSchema = typeof import("../../app/lib/db/acts-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");
type Acts = typeof import("../../app/lib/acts/acts.server");
type ActDomain = typeof import("../../app/lib/acts/act");
type Profile = typeof import("../../app/lib/profile/profile.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let actsSchema: ActsSchema;
let estimates: Estimates;
let revisions: Revisions;
let acts: Acts;
let actDomain: ActDomain;
let profile: Profile;

const day = (iso: string) => new Date(iso + "T00:00:00.000Z");

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedEstimate(userId = "user-a") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await estimates.addItem(userId, estimateId, sectionId, {
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli: 10_000,
    unitPriceMinor: 100_000,
  });
  await estimates.updateEstimateMeta(userId, estimateId, {
    title: "Ремонт кухни",
    number: "12/2026",
    documentDate: day("2026-12-01"),
    validUntil: null,
    clientName: "Иван Петров",
    clientPhone: "+7 900 111-22-33",
    objectName: "Квартира",
    address: "ул. Ленина, 1",
    note: null,
  });

  return { estimateId, sectionId };
}

async function itemIdOf(userId: string, estimateId: string): Promise<string> {
  const detail = await estimates.getEstimateForUser(userId, estimateId);
  const id = detail?.sections[0]?.items[0]?.id;

  if (!id) throw new Error("item missing");

  return id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  actsSchema = await import("../../app/lib/db/acts-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  revisions = await import("../../app/lib/estimates/revisions.server");
  acts = await import("../../app/lib/acts/acts.server");
  actDomain = await import("../../app/lib/acts/act");
  profile = await import("../../app/lib/profile/profile.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(actsSchema.estimateAct);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");

  await profile.saveProfile("user-a", {
    displayName: "Бригада Ивана",
    phone: "+7 900 111-22-33",
    email: "brigada@example.com",
    address: "г. Москва",
    legalName: "ИП Иванов Иван Иванович",
    inn: "7701234567",
    ogrn: "321770000000001",
    bankName: "Т-Банк",
    bankAccount: "40802810000000000001",
    bankBik: "044525974",
    bankCorrAccount: "30101810145250000974",
    termsIncluded: null,
    termsExcluded: null,
    termsDates: null,
    termsPayment: null,
    termsWarranty: null,
    termsForceMajeure: null,
  });
});

describe("issuing an act", () => {
  it("records actual volumes against the latest version and copies the requisites", async () => {
    const { estimateId } = await seedEstimate();
    const itemId = await itemIdOf("user-a", estimateId);
    const issued = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 4_000 }],
    });

    expect(issued.ok).toBe(true);

    const row = issued.ok ? issued.act : null;
    const snapshot = row ? actDomain.parseActSnapshot(row.snapshot) : null;

    expect(row).toMatchObject({
      amountMinor: 400_000,
      percentBasisPoints: 4_000,
      revisionNumber: 1,
    });
    expect(row?.number).toMatch(/^АКТ-\d{4}-0001$/);
    expect(snapshot).toMatchObject({
      buyer: { name: "Иван Петров", phone: "+7 900 111-22-33" },
      basis: { title: "Ремонт кухни", number: "12/2026", revisionNumber: 1 },
      period: {
        start: day("2026-12-01").toISOString(),
        end: day("2026-12-15").toISOString(),
      },
      lines: [
        {
          lineId: itemId,
          plannedQuantityMilli: 10_000,
          quantityMilli: 4_000,
          amountMinor: 400_000,
        },
      ],
      totals: { percentBasisPoints: 4_000 },
    });
    expect(snapshot?.seller.requisites).toEqual(
      expect.arrayContaining([
        {
          field: "legalName",
          label: "Исполнитель",
          value: "ИП Иванов Иван Иванович",
        },
        { field: "inn", label: "ИНН", value: "7701234567" },
      ]),
    );

    const share = await (
      await import("../../app/lib/estimates/share-token.server")
    ).getActiveShareLink(estimateId);

    expect(share).not.toBeNull();
  });

  it("does not mutate the estimate or the version it references", async () => {
    const { estimateId, sectionId } = await seedEstimate();
    const revision = await revisions.createEstimateRevision(
      "user-a",
      estimateId,
    );

    if (!revision) throw new Error("revision not created");

    const itemId = await itemIdOf("user-a", estimateId);
    const before = await estimates.getEstimateForUser("user-a", estimateId);
    const beforeRow = (
      await db
        .select()
        .from(estimatesSchema.estimate)
        .where(eq(estimatesSchema.estimate.id, estimateId))
    )[0];
    const beforeItems = await db.select().from(estimatesSchema.estimateItem);
    const beforeSnapshot = revision.revision.snapshot;

    const issued = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-10"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 2_500 }],
    });

    expect(issued.ok).toBe(true);

    const after = await estimates.getEstimateForUser("user-a", estimateId);
    const afterRow = (
      await db
        .select()
        .from(estimatesSchema.estimate)
        .where(eq(estimatesSchema.estimate.id, estimateId))
    )[0];
    const afterItems = await db.select().from(estimatesSchema.estimateItem);
    const afterRevision = await revisions.getEstimateRevisionForUser(
      "user-a",
      estimateId,
      revision.revision.id,
    );

    expect(after?.totalMinor).toBe(before?.totalMinor);
    expect(after?.sections).toEqual(before?.sections);
    expect(afterRow?.updatedAt.getTime()).toBe(beforeRow?.updatedAt.getTime());
    expect(afterItems).toEqual(beforeItems);
    expect(afterRevision?.revision.snapshot).toBe(beforeSnapshot);
    expect(sectionId).toBeTruthy();

    const listed = await acts.listActs("user-a", estimateId);

    expect(listed).toHaveLength(1);
    expect(listed[0]?.revisionId).toBe(revision.revision.id);
  });

  it("rejects more than the remaining planned volume", async () => {
    const { estimateId } = await seedEstimate();
    const itemId = await itemIdOf("user-a", estimateId);

    const issued = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 10_001 }],
    });

    expect(issued).toMatchObject({ ok: false, reason: "invalid" });
    expect(await acts.listActs("user-a", estimateId)).toEqual([]);

    const partial = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 7_500 }],
    });

    expect(partial.ok).toBe(true);

    const tooMuch = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-16"),
      periodEnd: day("2026-12-31"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 2_501 }],
    });

    expect(tooMuch).toMatchObject({ ok: false, reason: "invalid" });

    const rest = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-16"),
      periodEnd: day("2026-12-31"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 2_500 }],
    });

    expect(rest.ok).toBe(true);

    const basis = await acts.getActBasis("user-a", estimateId);

    expect(basis?.progress.complete).toBe(true);
    expect(basis?.progress.percentBasisPoints).toBe(10_000);
    expect(basis?.progress.closedTotalMinor).toBe(1_000_000);
  });
});

describe("duplicate periods", () => {
  it("warns about the same period and writes only after confirmation", async () => {
    const { estimateId } = await seedEstimate();
    const itemId = await itemIdOf("user-a", estimateId);
    const first = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 2_500 }],
    });

    expect(first.ok).toBe(true);

    const duplicate = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 2_500 }],
    });

    expect(duplicate).toMatchObject({ ok: false, reason: "duplicate" });
    expect(await acts.listActs("user-a", estimateId)).toHaveLength(1);

    const confirmed = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      confirmDuplicate: true,
      lines: [{ lineId: itemId, quantityMilli: 2_500 }],
    });

    expect(confirmed.ok).toBe(true);
    expect(await acts.listActs("user-a", estimateId)).toHaveLength(2);
    expect(
      (await acts.listActs("user-a", estimateId)).map((row) => row.number),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^АКТ-\d{4}-0001$/),
        expect.stringMatching(/^АКТ-\d{4}-0002$/),
      ]),
    );
  });

  it("allows another period with the same volumes", async () => {
    const { estimateId } = await seedEstimate();
    const itemId = await itemIdOf("user-a", estimateId);

    for (const [start, end] of [
      ["2026-12-01", "2026-12-15"],
      ["2026-12-16", "2026-12-31"],
    ] as const) {
      const issued = await acts.issueAct("user-a", estimateId, {
        periodStart: day(start),
        periodEnd: day(end),
        confirmDuplicate: false,
        lines: [{ lineId: itemId, quantityMilli: 2_500 }],
      });

      expect(issued.ok).toBe(true);
    }

    expect(await acts.listActs("user-a", estimateId)).toHaveLength(2);
  });
});

describe("ownership and progress", () => {
  it("answers a foreign estimate as missing and writes nothing", async () => {
    const foreign = await seedEstimate("user-b");
    const itemId = await itemIdOf("user-b", foreign.estimateId);

    expect(
      await acts.issueAct("user-a", foreign.estimateId, {
        periodStart: day("2026-12-01"),
        periodEnd: day("2026-12-15"),
        confirmDuplicate: false,
        lines: [{ lineId: itemId, quantityMilli: 1_000 }],
      }),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await acts.listActs("user-a", foreign.estimateId)).toEqual([]);

    const own = await seedEstimate();
    const foreignAct = await acts.issueAct("user-b", foreign.estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 1_000 }],
    });
    const foreignActId = foreignAct.ok ? foreignAct.act.id : "";

    expect(
      await acts.getActForUser("user-a", own.estimateId, foreignActId),
    ).toBeNull();
    expect(
      await acts.getActForEstimate(own.estimateId, foreignActId),
    ).toBeNull();
    expect(
      await acts.getActForEstimate(foreign.estimateId, foreignActId),
    ).not.toBeNull();
  });

  it("derives the public progress from every issued act", async () => {
    const { estimateId } = await seedEstimate();
    const itemId = await itemIdOf("user-a", estimateId);

    await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 2_500 }],
    });
    await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-16"),
      periodEnd: day("2026-12-31"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 5_000 }],
    });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    if (!detail) throw new Error("estimate missing");

    const publicProgress = await acts.getPublicActProgress(estimateId, detail);

    expect(publicProgress.acts).toHaveLength(2);
    expect(publicProgress.progress.percentBasisPoints).toBe(7_500);
    expect(publicProgress.progress.closedTotalMinor).toBe(750_000);
    expect(publicProgress.progress.documentTotalMinor).toBe(1_000_000);
    expect(publicProgress.progress.complete).toBe(false);
  });
});
