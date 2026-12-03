process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");
type Approvals = typeof import("../../app/lib/estimates/approval.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let notificationsSchema: NotificationsSchema;
let estimates: Estimates;
let statusServer: StatusServer;
let revisions: Revisions;
let approvals: Approvals;
let share: Share;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function ownedEstimate(userId = "user-a"): Promise<string> {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  const itemId = await estimates.addItem(userId, estimateId, sectionId, {
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli: 10_000,
    unitPriceMinor: 100_000,
  });

  if (!itemId) throw new Error("item not created");

  return estimateId;
}

function submission(
  estimateId: string,
  overrides: Partial<Parameters<Approvals["recordEstimateApproval"]>[0]> = {},
): Parameters<Approvals["recordEstimateApproval"]>[0] {
  return {
    userId: "user-a",
    estimateId,
    kind: "approved",
    name: "Иван Петров",
    phone: "+7 900 111-22-33",
    email: null,
    comment: "",
    consentText: "Согласен на обработку данных.",
    consentVersion: "2026-12-03",
    ipAddress: "203.0.113.10",
    userAgent: "Mozilla/5.0 Test",
    shareToken: "a".repeat(43),
    ...overrides,
  };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");
  revisions = await import("../../app/lib/estimates/revisions.server");
  approvals = await import("../../app/lib/estimates/approval.server");
  share = await import("../../app/lib/estimates/share-token.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("estimate approval evidence", () => {
  it("snapshots the live document when no version exists and stores server evidence", async () => {
    const estimateId = await ownedEstimate();

    await statusServer.moveEstimateStatus("user-a", estimateId, "send");

    const result = await approvals.recordEstimateApproval(
      submission(estimateId, {
        ipAddress: "203.0.113.10",
        userAgent: "Mozilla/5.0 Test",
      }),
    );

    expect(result).toMatchObject({ ok: true, created: true, emailed: false });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail).toMatchObject({ status: "approved" });
    expect(detail?.approvedAt).toBeInstanceOf(Date);

    const versions = await revisions.listEstimateRevisions(
      "user-a",
      estimateId,
    );

    expect(versions).toHaveLength(1);
    expect(versions?.[0]?.revision).toMatchObject({
      number: 1,
      kind: "approval",
    });

    const rows = await approvals.listEstimateApprovals("user-a", estimateId);

    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toMatchObject({
      estimateId,
      userId: "user-a",
      revisionId: versions?.[0]?.revision.id,
      revisionNumber: 1,
      kind: "approved",
      name: "Иван Петров",
      phone: "+7 900 111-22-33",
      ipAddress: "203.0.113.10",
      userAgent: "Mozilla/5.0 Test",
      consentText: "Согласен на обработку данных.",
      consentVersion: "2026-12-03",
    });
    expect(rows?.[0]?.approvedAt).toBeInstanceOf(Date);
  });

  it("links the latest saved version instead of snapshotting a new one", async () => {
    const estimateId = await ownedEstimate();

    await statusServer.moveEstimateStatus("user-a", estimateId, "send");
    await revisions.createEstimateRevision("user-a", estimateId, {
      label: "Первая",
    });
    const latest = await revisions.createEstimateRevision(
      "user-a",
      estimateId,
      { label: "Вторая" },
    );

    const result = await approvals.recordEstimateApproval(
      submission(estimateId),
    );

    expect(result).toMatchObject({ ok: true, created: true });

    if (!result.ok) return;

    expect(result.approval.revisionId).toBe(latest?.revision.id);
    expect(result.approval.revisionNumber).toBe(2);

    const versions = await revisions.listEstimateRevisions(
      "user-a",
      estimateId,
    );

    expect(versions).toHaveLength(2);
  });

  it("answers a repeat approval with the existing row and one notification", async () => {
    const estimateId = await ownedEstimate();

    await statusServer.moveEstimateStatus("user-a", estimateId, "send");

    const first = await approvals.recordEstimateApproval(
      submission(estimateId),
    );
    const approvedAt = await estimates.getEstimateForUser("user-a", estimateId);

    await new Promise((resolve) => setTimeout(resolve, 5));

    const second = await approvals.recordEstimateApproval(
      submission(estimateId),
    );

    expect(first).toMatchObject({ ok: true, created: true });
    expect(second).toMatchObject({ ok: true, created: false, emailed: false });

    if (!first.ok || !second.ok) return;

    expect(second.approval.id).toBe(first.approval.id);

    const rows = await approvals.listEstimateApprovals("user-a", estimateId);

    expect(rows).toHaveLength(1);

    const after = await estimates.getEstimateForUser("user-a", estimateId);

    expect(after?.approvedAt).toEqual(approvedAt?.approvedAt);

    const events = await db
      .select()
      .from(notificationsSchema.notificationEvent);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: "estimate.approved",
      objectId: first.approval.id,
    });
  });

  it("requires a reason and moves a rejection to the rejected phase", async () => {
    const estimateId = await ownedEstimate();

    await statusServer.moveEstimateStatus("user-a", estimateId, "send");

    const withoutReason = await approvals.recordEstimateApproval(
      submission(estimateId, { kind: "rejected", comment: "" }),
    );

    expect(withoutReason).toEqual({ ok: false, reason: "invalid_transition" });
    expect(
      await approvals.listEstimateApprovals("user-a", estimateId),
    ).toHaveLength(0);

    const rejected = await approvals.recordEstimateApproval(
      submission(estimateId, { kind: "rejected", comment: "Дорого" }),
    );

    expect(rejected).toMatchObject({ ok: true, created: true });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail).toMatchObject({
      status: "rejected",
      rejectionReason: "Дорого",
    });

    const rows = await approvals.listEstimateApprovals("user-a", estimateId);

    expect(rows?.[0]).toMatchObject({ kind: "rejected", comment: "Дорого" });
    expect(rows?.[0]?.rejectedAt).toBeInstanceOf(Date);
  });

  it("stores a question without changing the status", async () => {
    const estimateId = await ownedEstimate();

    await statusServer.moveEstimateStatus("user-a", estimateId, "send");

    const result = await approvals.recordEstimateApproval(
      submission(estimateId, {
        kind: "question",
        comment: "Можно скидку?",
      }),
    );

    expect(result).toMatchObject({ ok: true, created: true });

    const detail = await estimates.getEstimateForUser("user-a", estimateId);

    expect(detail).toMatchObject({ status: "sent", approvedAt: null });

    const events = await db
      .select()
      .from(notificationsSchema.notificationEvent);

    expect(events[0]).toMatchObject({ eventType: "estimate.question" });
  });

  it("does not record anything for a foreign estimate", async () => {
    const foreign = await ownedEstimate("user-b");

    await statusServer.moveEstimateStatus("user-b", foreign, "send");

    expect(await approvals.recordEstimateApproval(submission(foreign))).toEqual(
      { ok: false, reason: "not_found" },
    );
    expect(await approvals.listEstimateApprovals("user-a", foreign)).toBeNull();
    expect(
      await approvals.getLatestApprovedApproval("user-a", foreign),
    ).toBeNull();
  });

  it("removes evidence cleanly when the account is deleted", async () => {
    const estimateId = await ownedEstimate();

    await statusServer.moveEstimateStatus("user-a", estimateId, "send");
    await approvals.recordEstimateApproval(submission(estimateId));

    await db.delete(authSchema.user).run();

    expect(
      await db.select().from(estimatesSchema.estimateApproval),
    ).toHaveLength(0);
    expect(
      await db.select().from(estimatesSchema.estimateRevision),
    ).toHaveLength(0);
  });

  it("reads an expired share link as missing while a live one still resolves", async () => {
    const estimateId = await ownedEstimate();
    const expired = await share.issueShareLink("user-a", estimateId, {
      expiresAt: new Date(Date.now() - 1_000),
    });
    const live = await share.issueShareLink("user-a", estimateId, {
      expiresAt: new Date(Date.now() + 60_000),
    });

    expect(await share.resolveShareLink(expired!.token)).toBeNull();
    expect(await share.resolveShareLink(live!.token)).toEqual({
      estimateId,
      userId: "user-a",
    });
  });
});
