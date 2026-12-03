process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type InvoicesSchema = typeof import("../../app/lib/db/invoices-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");
type Invoices = typeof import("../../app/lib/invoices/invoices.server");
type Variants = typeof import("../../app/lib/estimates/variants.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Profile = typeof import("../../app/lib/profile/profile.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let invoicesSchema: InvoicesSchema;
let estimates: Estimates;
let revisions: Revisions;
let invoices: Invoices;
let variants: Variants;
let share: Share;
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

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  invoicesSchema = await import("../../app/lib/db/invoices-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  revisions = await import("../../app/lib/estimates/revisions.server");
  invoices = await import("../../app/lib/invoices/invoices.server");
  variants = await import("../../app/lib/estimates/variants.server");
  share = await import("../../app/lib/estimates/share-token.server");
  profile = await import("../../app/lib/profile/profile.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(invoicesSchema.invoice);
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

describe("issuing an invoice", () => {
  it("takes the amount, purpose and requisites from the estimate", async () => {
    const { estimateId } = await seedEstimate();

    const issued = await invoices.issueInvoice("user-a", estimateId, {
      revisionId: null,
      documentDate: day("2026-12-03"),
      purpose: null,
    });

    expect(issued).toMatchObject({
      ok: true,
      invoice: {
        number: "СЧ-2026-0001",
        amountMinor: 1_000_000,
        status: "issued",
        purpose: "Оплата по смете № 12/2026 «Ремонт кухни»",
      },
    });

    const row = issued.ok ? issued.invoice : null;
    const snapshot = row ? invoices.parseInvoiceSnapshot(row.snapshot) : null;

    expect(snapshot).toMatchObject({
      buyer: { name: "Иван Петров", phone: "+7 900 111-22-33" },
      basis: { title: "Ремонт кухни", number: "12/2026", variant: "standard" },
    });
    expect(snapshot?.seller.requisites).toEqual(
      expect.arrayContaining([
        {
          field: "legalName",
          label: "Исполнитель",
          value: "ИП Иванов Иван Иванович",
        },
        { field: "inn", label: "ИНН", value: "7701234567" },
        {
          field: "bankAccount",
          label: "Расчётный счёт",
          value: "40802810000000000001",
        },
      ]),
    );

    // The invoice points at the living public estimate page.
    expect(await share.getActiveShareLink(estimateId)).not.toBeNull();
  });

  it("follows the active budget variant and keeps a later edit out", async () => {
    const { estimateId, sectionId } = await seedEstimate();

    await db.insert(estimatesSchema.estimateItem).values({
      id: randomUUID(),
      sectionId,
      name: "Премиум-материал",
      unit: "компл.",
      quantityMilli: 1_000,
      unitPriceMinor: 500_000,
      kind: "material",
      variantGroup: "premium",
      position: 1,
    });
    await variants.setEstimateVariant("user-a", estimateId, "premium");

    const premium = await estimates.getEstimateForUser("user-a", estimateId);

    expect(premium?.totalMinor).toBe(1_500_000);

    const issued = await invoices.issueInvoice("user-a", estimateId, {
      revisionId: null,
      documentDate: day("2026-12-03"),
      purpose: "Оплата премиум-варианта",
    });

    expect(issued).toMatchObject({
      ok: true,
      invoice: { amountMinor: 1_500_000 },
    });

    await estimates.saveItem(
      "user-a",
      estimateId,
      sectionId,
      (await estimates.getEstimateForUser("user-a", estimateId))!.sections[0]!
        .items[0]!.id,
      {
        name: "Поклейка обоев",
        unit: "м²",
        quantityMilli: 20_000,
        unitPriceMinor: 100_000,
      },
    );

    const listed = await invoices.listInvoices("user-a", estimateId);

    expect(listed[0]?.amountMinor).toBe(1_500_000);
  });

  it("can issue from an immutable revision after the live estimate changed", async () => {
    const { estimateId, sectionId } = await seedEstimate();
    const saved = await revisions.createEstimateRevision("user-a", estimateId);

    if (!saved) throw new Error("revision not created");

    const itemId = (await estimates.getEstimateForUser("user-a", estimateId))!
      .sections[0]!.items[0]!.id;

    await estimates.saveItem("user-a", estimateId, sectionId, itemId, {
      name: "Поклейка обоев",
      unit: "м²",
      quantityMilli: 20_000,
      unitPriceMinor: 100_000,
    });

    const issued = await invoices.issueInvoice("user-a", estimateId, {
      revisionId: saved.revision.id,
      documentDate: day("2026-12-03"),
      purpose: null,
    });

    expect(issued).toMatchObject({
      ok: true,
      invoice: { amountMinor: 1_000_000 },
    });

    const row = issued.ok ? issued.invoice : null;
    const snapshot = row ? invoices.parseInvoiceSnapshot(row.snapshot) : null;

    expect(row?.revisionId).toBe(saved.revision.id);
    expect(snapshot?.basis.revisionNumber).toBe(1);
  });
});

describe("number uniqueness", () => {
  it("numbers sequentially per owner and restarts for another owner", async () => {
    const first = await seedEstimate();
    const second = await seedEstimate("user-b");

    const one = await invoices.issueInvoice("user-a", first.estimateId, {
      revisionId: null,
      documentDate: day("2026-12-03"),
      purpose: null,
    });
    const two = await invoices.issueInvoice("user-a", first.estimateId, {
      revisionId: null,
      documentDate: day("2026-12-03"),
      purpose: null,
    });
    const foreign = await invoices.issueInvoice("user-b", second.estimateId, {
      revisionId: null,
      documentDate: day("2026-12-03"),
      purpose: null,
    });

    expect(one).toMatchObject({
      ok: true,
      invoice: { number: "СЧ-2026-0001" },
    });
    expect(two).toMatchObject({
      ok: true,
      invoice: { number: "СЧ-2026-0002" },
    });
    expect(foreign).toMatchObject({
      ok: true,
      invoice: { number: "СЧ-2026-0001" },
    });

    expect(
      await invoices.listInvoices("user-a", first.estimateId),
    ).toHaveLength(2);
  });
});

describe("ownership and cancellation", () => {
  it("answers a foreign estimate as missing and writes nothing", async () => {
    const foreign = await seedEstimate("user-b");

    expect(
      await invoices.issueInvoice("user-a", foreign.estimateId, {
        revisionId: null,
        documentDate: day("2026-12-03"),
        purpose: null,
      }),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await invoices.listInvoices("user-a", foreign.estimateId)).toEqual(
      [],
    );

    const foreignRevision = await revisions.createEstimateRevision(
      "user-b",
      foreign.estimateId,
    );
    const own = await seedEstimate();

    expect(
      await invoices.issueInvoice("user-a", own.estimateId, {
        revisionId: foreignRevision!.revision.id,
        documentDate: day("2026-12-03"),
        purpose: null,
      }),
    ).toEqual({ ok: false, reason: "revision_not_found" });
  });

  it("cancels an issued invoice once and keeps it in the list", async () => {
    const { estimateId } = await seedEstimate();
    const issued = await invoices.issueInvoice("user-a", estimateId, {
      revisionId: null,
      documentDate: day("2026-12-03"),
      purpose: null,
    });
    const id = issued.ok ? issued.invoice.id : "";

    expect(
      await invoices.cancelInvoice("user-a", estimateId, id),
    ).toMatchObject({
      ok: true,
      invoice: { status: "canceled" },
    });
    expect(await invoices.cancelInvoice("user-a", estimateId, id)).toEqual({
      ok: false,
      reason: "not_cancelable",
    });
    expect(await invoices.listInvoices("user-a", estimateId)).toHaveLength(1);
  });
});
