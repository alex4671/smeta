process.env.DATABASE_URL = ":memory:";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ContractsSchema = typeof import("../../app/lib/db/contracts-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");
type Approvals = typeof import("../../app/lib/estimates/approval.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Profile = typeof import("../../app/lib/profile/profile.server");
type Contracts = typeof import("../../app/lib/contracts/contract.server");
type ContractDomain = typeof import("../../app/lib/contracts/contract");
type ContractHash =
  typeof import("../../app/lib/contracts/contract-hash.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let contractsSchema: ContractsSchema;
let estimates: Estimates;
let revisions: Revisions;
let statusServer: StatusServer;
let approvals: Approvals;
let share: Share;
let profile: Profile;
let contracts: Contracts;
let domain: ContractDomain;
let hashes: ContractHash;

const DAY = new Date("2026-12-03T10:00:00.000Z");
const LATER = new Date("2026-12-03T10:05:00.000Z");
const TTL_LATER = new Date(DAY.getTime() + 11 * 60_000);

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedEstimate(userId = "user-a"): Promise<string> {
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
    documentDate: DAY,
    validUntil: null,
    clientName: "Иван Петров",
    clientPhone: "+7 900 111-22-33",
    objectName: "Квартира",
    address: "ул. Ленина, 1",
    note: null,
  });

  return estimateId;
}

function signature(overrides: Record<string, unknown> = {}) {
  return {
    method: "click" as const,
    name: "Мария Иванова",
    phone: "+7 900 222-33-44",
    email: null,
    code: null,
    consentText: "Согласен с договором.",
    consentVersion: "2026-12-03",
    ipAddress: "203.0.113.10",
    userAgent: "Mozilla/5.0 Test",
    now: LATER,
    ...overrides,
  };
}

function codeInput(email = "maria@example.com") {
  return {
    userId: "user-a",
    estimateId: "",
    contractId: "",
    email,
  };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  contractsSchema = await import("../../app/lib/db/contracts-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  revisions = await import("../../app/lib/estimates/revisions.server");
  statusServer = await import("../../app/lib/estimates/status.server");
  approvals = await import("../../app/lib/estimates/approval.server");
  share = await import("../../app/lib/estimates/share-token.server");
  profile = await import("../../app/lib/profile/profile.server");
  contracts = await import("../../app/lib/contracts/contract.server");
  domain = await import("../../app/lib/contracts/contract");
  hashes = await import("../../app/lib/contracts/contract-hash.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(contractsSchema.contractSignatureCode);
  await db.delete(contractsSchema.estimateContract);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateRevision);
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
    termsIncluded: "Работы и материалы по смете.",
    termsExcluded: null,
    termsDates: "30 рабочих дней.",
    termsPayment: "Аванс 50%, остаток после приёмки.",
    termsWarranty: "12 месяцев.",
    termsForceMajeure: null,
  });
  await profile.saveProfile("user-b", {
    displayName: "Другая бригада",
    phone: null,
    email: null,
    address: null,
    legalName: null,
    inn: null,
    ogrn: null,
    bankName: null,
    bankAccount: null,
    bankBik: null,
    bankCorrAccount: null,
    termsIncluded: null,
    termsExcluded: null,
    termsDates: null,
    termsPayment: null,
    termsWarranty: null,
    termsForceMajeure: null,
  });
});

describe("forming a contract", () => {
  it("snapshots a version when the estimate has none and stores a matching hash", async () => {
    const estimateId = await seedEstimate();
    const result = await contracts.createContract("user-a", estimateId, {
      now: DAY,
    });

    expect(result).toMatchObject({ ok: true, created: true });

    if (!result.ok) return;

    const row = result.contract;
    const snapshot = domain.parseContractSnapshot(row.snapshot);

    expect(row).toMatchObject({
      estimateId,
      userId: "user-a",
      revisionNumber: 1,
      number: expect.stringMatching(/^ДГ-2026-0001$/),
      status: "issued",
      signerName: null,
      signedAt: null,
    });
    expect(row.contentHash).toBe(hashes.hashContractSnapshot(row.snapshot));
    expect(row.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(snapshot).toMatchObject({
      subject: "Выполнение работ по смете № 12/2026 «Ремонт кухни»",
      buyer: { name: "Иван Петров", phone: "+7 900 111-22-33" },
      seller: { name: "Бригада Ивана" },
      amountMinor: 1_000_000,
      estimate: { revisionNumber: 1, variant: "standard" },
    });

    const versions = await revisions.listEstimateRevisions(
      "user-a",
      estimateId,
    );

    expect(versions).toHaveLength(1);
    expect(versions?.[0]?.revision).toMatchObject({
      number: 1,
      label: "Версия для договора",
    });
    expect(await share.getActiveShareLink(estimateId)).not.toBeNull();
  });

  it("uses the approved version even when a newer one exists", async () => {
    const estimateId = await seedEstimate();

    await statusServer.moveEstimateStatus("user-a", estimateId, "send");
    await revisions.createEstimateRevision("user-a", estimateId, {
      label: "Первая",
    });
    await approvals.recordEstimateApproval({
      userId: "user-a",
      estimateId,
      kind: "approved",
      name: "Иван Петров",
      phone: "+7 900 111-22-33",
      email: null,
      comment: "",
      consentText: "Согласен.",
      consentVersion: "2026-12-03",
      ipAddress: "203.0.113.10",
      userAgent: "Mozilla/5.0 Test",
      shareToken: "a".repeat(43),
    });
    await revisions.createEstimateRevision("user-a", estimateId, {
      label: "Вторая",
    });

    const result = await contracts.createContract("user-a", estimateId, {
      now: DAY,
    });

    expect(result).toMatchObject({ ok: true, created: true });

    if (!result.ok) return;

    expect(result.contract.revisionNumber).toBe(1);
    expect(
      domain.parseContractSnapshot(result.contract.snapshot)?.estimate
        .revisionNumber,
    ).toBe(1);
  });

  it("uses the latest saved version when nothing was approved", async () => {
    const estimateId = await seedEstimate();

    await revisions.createEstimateRevision("user-a", estimateId);
    await revisions.createEstimateRevision("user-a", estimateId);

    const result = await contracts.createContract("user-a", estimateId, {
      now: DAY,
    });

    expect(result).toMatchObject({ ok: true, created: true });

    if (!result.ok) return;

    expect(result.contract.revisionNumber).toBe(2);
    expect(
      (await revisions.listEstimateRevisions("user-a", estimateId))?.length,
    ).toBe(2);
  });

  it("returns the existing contract for the same version instead of writing twice", async () => {
    const estimateId = await seedEstimate();
    const first = await contracts.createContract("user-a", estimateId, {
      now: DAY,
    });
    const second = await contracts.createContract("user-a", estimateId, {
      now: LATER,
    });

    expect(first.ok && first.created).toBe(true);
    expect(second).toMatchObject({ ok: true, created: false });

    if (!first.ok || !second.ok) return;

    expect(second.contract.id).toBe(first.contract.id);
    expect(
      await db.select().from(contractsSchema.estimateContract),
    ).toHaveLength(1);
    expect(
      (await revisions.listEstimateRevisions("user-a", estimateId))?.length,
    ).toBe(1);
  });

  it("refuses a contract without a named buyer or seller", async () => {
    const estimateId = await seedEstimate();

    await estimates.updateEstimateMeta("user-a", estimateId, {
      title: "Ремонт кухни",
      number: "12/2026",
      documentDate: DAY,
      validUntil: null,
      clientName: null,
      clientPhone: null,
      objectName: null,
      address: null,
      note: null,
    });

    expect(
      await contracts.createContract("user-a", estimateId, { now: DAY }),
    ).toEqual({ ok: false, reason: "missing_party" });
    expect(
      await db.select().from(contractsSchema.estimateContract),
    ).toHaveLength(0);
  });

  it("answers a foreign estimate as missing", async () => {
    const foreign = await seedEstimate("user-b");

    expect(
      await contracts.createContract("user-a", foreign, { now: DAY }),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(
      await db.select().from(contractsSchema.estimateContract),
    ).toHaveLength(0);
  });
});

async function issued(estimateId: string) {
  const created = await contracts.createContract("user-a", estimateId, {
    now: DAY,
  });

  if (!created.ok) throw new Error("contract not created");

  return created.contract;
}

describe("signing a contract", () => {
  it("records the click evidence and keeps the document hash unchanged", async () => {
    const estimateId = await seedEstimate();
    const before = await issued(estimateId);
    const signed = await contracts.signContract({
      ...signature({ email: "maria@example.com" }),
      userId: "user-a",
      estimateId,
      contractId: before.id,
    });

    expect(signed).toMatchObject({ ok: true, created: true });

    if (!signed.ok) return;

    expect(signed.contract).toMatchObject({
      status: "signed",
      signerName: "Мария Иванова",
      signerPhone: "+7 900 222-33-44",
      signerEmail: "maria@example.com",
      signatureMethod: "click",
      signatureIp: "203.0.113.10",
      signatureUserAgent: "Mozilla/5.0 Test",
      consentText: "Согласен с договором.",
      consentVersion: "2026-12-03",
    });
    expect(signed.contract.signedAt).toEqual(LATER);
    expect(signed.contract.snapshot).toBe(before.snapshot);
    expect(signed.contract.contentHash).toBe(before.contentHash);
    expect(signed.contract.signatureHash).toBe(
      hashes.hashContractSignature({
        documentHash: before.contentHash,
        method: "click",
        name: "Мария Иванова",
        phone: "+7 900 222-33-44",
        email: "maria@example.com",
        signedAt: LATER.toISOString(),
        ipAddress: "203.0.113.10",
        userAgent: "Mozilla/5.0 Test",
      }),
    );
  });

  it("is idempotent and never rewrites the first signature", async () => {
    const estimateId = await seedEstimate();
    const contract = await issued(estimateId);
    const first = await contracts.signContract({
      ...signature(),
      userId: "user-a",
      estimateId,
      contractId: contract.id,
    });

    if (!first.ok) throw new Error("not signed");

    const repeat = await contracts.signContract({
      ...signature({ name: "Другой Человек", now: TTL_LATER }),
      userId: "user-a",
      estimateId,
      contractId: contract.id,
    });

    expect(repeat).toMatchObject({ ok: true, created: false });

    if (!repeat.ok) return;

    expect(repeat.contract.id).toBe(first.contract.id);
    expect(repeat.contract.signerName).toBe("Мария Иванова");
    expect(repeat.contract.signedAt).toEqual(LATER);
    expect(repeat.contract.signatureHash).toBe(first.contract.signatureHash);
    expect(
      await db.select().from(contractsSchema.estimateContract),
    ).toHaveLength(1);
  });

  it("requires an email and a matching one-time code", async () => {
    const estimateId = await seedEstimate();
    const contract = await issued(estimateId);
    const delivered: Array<{ email: string; code: string }> = [];
    const requested = await contracts.requestContractSignatureCode(
      { ...codeInput(), estimateId, contractId: contract.id },
      {
        now: DAY,
        deliver: async (input) => {
          delivered.push({ email: input.email, code: input.code });
        },
      },
    );

    expect(requested).toMatchObject({ ok: true });

    const sent = delivered[0];

    if (!sent) throw new Error("code not delivered");

    expect(sent.email).toBe("maria@example.com");
    expect(sent.code).toMatch(/^\d{6}$/);

    const wrong = await contracts.signContract({
      ...signature({
        method: "otp",
        email: "maria@example.com",
        code: "000000",
        now: LATER,
      }),
      userId: "user-a",
      estimateId,
      contractId: contract.id,
    });

    expect(wrong).toEqual({ ok: false, reason: "code_invalid" });

    const signed = await contracts.signContract({
      ...signature({
        method: "otp",
        email: "maria@example.com",
        code: sent.code,
        now: LATER,
      }),
      userId: "user-a",
      estimateId,
      contractId: contract.id,
    });

    expect(signed).toMatchObject({ ok: true, created: true });

    if (!signed.ok) return;

    expect(signed.contract.signatureMethod).toBe("otp");
    expect(signed.contract.signerEmail).toBe("maria@example.com");

    const challenge = (
      await db.select().from(contractsSchema.contractSignatureCode)
    )[0];

    expect(challenge?.consumedAt).toBeInstanceOf(Date);

    expect(
      await contracts.requestContractSignatureCode(
        { ...codeInput(), estimateId, contractId: contract.id },
        { now: LATER },
      ),
    ).toEqual({ ok: false, reason: "already_signed" });
  });

  it("rejects an expired code and a code after too many attempts", async () => {
    const estimateId = await seedEstimate();
    const contract = await issued(estimateId);
    const delivered: string[] = [];
    const deliver = async (input: { code: string }) => {
      delivered.push(input.code);
    };

    await contracts.requestContractSignatureCode(
      { ...codeInput(), estimateId, contractId: contract.id },
      { now: DAY, deliver },
    );

    const sentCode = delivered[0];

    if (!sentCode) throw new Error("code not delivered");

    expect(
      await contracts.signContract({
        ...signature({
          method: "otp",
          email: "maria@example.com",
          code: sentCode,
          now: TTL_LATER,
        }),
        userId: "user-a",
        estimateId,
        contractId: contract.id,
      }),
    ).toEqual({ ok: false, reason: "code_expired" });

    await contracts.requestContractSignatureCode(
      { ...codeInput(), estimateId, contractId: contract.id },
      { now: DAY, deliver },
    );

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(
        await contracts.signContract({
          ...signature({
            method: "otp",
            email: "maria@example.com",
            code: "000000",
            now: LATER,
          }),
          userId: "user-a",
          estimateId,
          contractId: contract.id,
        }),
      ).toEqual({ ok: false, reason: "code_invalid" });
    }

    expect(
      await contracts.signContract({
        ...signature({
          method: "otp",
          email: "maria@example.com",
          code: sentCode,
          now: LATER,
        }),
        userId: "user-a",
        estimateId,
        contractId: contract.id,
      }),
    ).toEqual({ ok: false, reason: "code_invalid" });
  });

  it("reports an unavailable mailer instead of pretending a code was sent", async () => {
    const estimateId = await seedEstimate();
    const contract = await issued(estimateId);

    expect(
      await contracts.requestContractSignatureCode(
        { ...codeInput("not-an-email"), estimateId, contractId: contract.id },
        { now: DAY },
      ),
    ).toEqual({ ok: false, reason: "invalid_email" });

    expect(
      await contracts.requestContractSignatureCode(
        { ...codeInput(), estimateId, contractId: contract.id },
        { now: DAY },
      ),
    ).toEqual({ ok: false, reason: "email_unavailable" });
    expect(
      await db.select().from(contractsSchema.contractSignatureCode),
    ).toHaveLength(0);
  });

  it("answers a foreign contract as missing", async () => {
    const foreign = await seedEstimate("user-b");
    const created = await contracts.createContract("user-b", foreign, {
      now: DAY,
    });

    if (!created.ok) throw new Error("contract not created");

    expect(
      await contracts.signContract({
        ...signature(),
        userId: "user-a",
        estimateId: foreign,
        contractId: created.contract.id,
      }),
    ).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("terminating a contract", () => {
  it("adds a status and a reason without rewriting the signature", async () => {
    const estimateId = await seedEstimate();
    const created = await contracts.createContract("user-a", estimateId, {
      now: DAY,
    });

    if (!created.ok) throw new Error("contract not created");

    const signed = await contracts.signContract({
      ...signature(),
      userId: "user-a",
      estimateId,
      contractId: created.contract.id,
    });

    if (!signed.ok) throw new Error("contract not signed");

    const before = signed.contract;
    const terminated = await contracts.terminateContract({
      userId: "user-a",
      estimateId,
      contractId: before.id,
      reason: "Заказчик передумал",
      now: TTL_LATER,
    });

    expect(terminated).toMatchObject({ ok: true, created: true });

    if (!terminated.ok) return;

    expect(terminated.contract).toMatchObject({
      status: "terminated",
      terminationReason: "Заказчик передумал",
      signerName: before.signerName,
      signerPhone: before.signerPhone,
      signatureMethod: before.signatureMethod,
      signatureHash: before.signatureHash,
      contentHash: before.contentHash,
      snapshot: before.snapshot,
    });
    expect(terminated.contract.terminatedAt).toEqual(TTL_LATER);
    expect(terminated.contract.signedAt).toEqual(before.signedAt);

    expect(
      await contracts.signContract({
        ...signature({ now: TTL_LATER }),
        userId: "user-a",
        estimateId,
        contractId: before.id,
      }),
    ).toEqual({ ok: false, reason: "terminated" });

    const repeat = await contracts.terminateContract({
      userId: "user-a",
      estimateId,
      contractId: before.id,
      reason: "Другая причина",
      now: TTL_LATER,
    });

    expect(repeat).toMatchObject({ ok: true, created: false });

    expect(repeat.ok ? repeat.contract.terminationReason : null).toBe(
      "Заказчик передумал",
    );
  });

  it("terminates an unsigned contract and closes signing", async () => {
    const estimateId = await seedEstimate();
    const created = await contracts.createContract("user-a", estimateId, {
      now: DAY,
    });

    if (!created.ok) throw new Error("contract not created");

    const terminated = await contracts.terminateContract({
      userId: "user-a",
      estimateId,
      contractId: created.contract.id,
      reason: "Отозван исполнителем",
      now: LATER,
    });

    expect(terminated).toMatchObject({ ok: true, created: true });
    expect(
      await contracts.signContract({
        ...signature({ now: TTL_LATER }),
        userId: "user-a",
        estimateId,
        contractId: created.contract.id,
      }),
    ).toEqual({ ok: false, reason: "terminated" });
  });
});

describe("lifecycle", () => {
  it("removes contracts and codes when the account is deleted", async () => {
    const estimateId = await seedEstimate();
    const created = await contracts.createContract("user-a", estimateId, {
      now: DAY,
    });

    if (!created.ok) throw new Error("contract not created");

    await contracts.requestContractSignatureCode(
      { ...codeInput(), estimateId, contractId: created.contract.id },
      { now: DAY, deliver: async () => {} },
    );
    await db.delete(authSchema.user).where(eq(authSchema.user.id, "user-a"));

    expect(
      await db.select().from(contractsSchema.estimateContract),
    ).toHaveLength(0);
    expect(
      await db.select().from(contractsSchema.contractSignatureCode),
    ).toHaveLength(0);
  });
});
