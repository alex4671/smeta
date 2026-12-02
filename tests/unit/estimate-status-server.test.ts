process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type Schema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");

let db: Db;
let schema: Schema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let statusServer: StatusServer;

async function seedUser(id: string) {
  await db.insert(schema.user).values({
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
  schema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(schema.user);
});

describe("estimate status moves", () => {
  it("walks draft to completed and stamps each phase once", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");

    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "draft",
      sentAt: null,
      viewedAt: null,
      approvedAt: null,
      completedAt: null,
      archivedAt: null,
      rejectionReason: null,
    });

    expect(
      await statusServer.moveEstimateStatus("user-a", id, "send"),
    ).toMatchObject({
      applied: true,
      status: "sent",
    });
    expect(
      await statusServer.moveEstimateStatus("user-a", id, "view"),
    ).toMatchObject({
      applied: true,
      status: "viewed",
    });
    expect(
      await statusServer.moveEstimateStatus("user-a", id, "approve"),
    ).toMatchObject({
      applied: true,
      status: "approved",
    });
    expect(
      await statusServer.moveEstimateStatus("user-a", id, "start"),
    ).toMatchObject({
      applied: true,
      status: "in_progress",
    });
    expect(
      await statusServer.moveEstimateStatus("user-a", id, "complete"),
    ).toMatchObject({
      applied: true,
      status: "completed",
    });

    const detail = await estimates.getEstimateForUser("user-a", id);

    expect(detail).toMatchObject({ status: "completed" });
    expect(detail?.sentAt).toBeInstanceOf(Date);
    expect(detail?.viewedAt).toBeInstanceOf(Date);
    expect(detail?.approvedAt).toBeInstanceOf(Date);
    expect(detail?.completedAt).toBeInstanceOf(Date);
  });

  it("keeps the first view timestamp when the page is opened again", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");

    await statusServer.moveEstimateStatus("user-a", id, "send");
    await statusServer.moveEstimateStatus("user-a", id, "view");

    const firstView = (await estimates.getEstimateForUser("user-a", id))
      ?.viewedAt;

    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(await statusServer.applyPublicEstimateStatus(id, "view")).toEqual({
      applied: true,
      status: "viewed",
      changed: false,
    });
    expect(
      (await estimates.getEstimateForUser("user-a", id))?.viewedAt,
    ).toEqual(firstView);
  });

  it("rejects an invalid transition and writes nothing", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");

    expect(
      await statusServer.moveEstimateStatus("user-a", id, "complete"),
    ).toEqual({ applied: false, reason: "invalid_transition" });
    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "draft",
      completedAt: null,
    });
  });

  it("requires a reason to reject and trims the stored text", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");
    await statusServer.moveEstimateStatus("user-a", id, "send");

    expect(
      await statusServer.moveEstimateStatus("user-a", id, "reject", {
        reason: "   ",
      }),
    ).toEqual({ applied: false, reason: "reason_required" });
    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "sent",
      rejectionReason: null,
    });

    expect(
      await statusServer.moveEstimateStatus("user-a", id, "reject", {
        reason: "  Дорого  ",
      }),
    ).toMatchObject({ applied: true, status: "rejected" });

    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "rejected",
      rejectionReason: "Дорого",
    });
  });

  it("returns a rejected estimate to draft and clears the rejection", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");
    await statusServer.moveEstimateStatus("user-a", id, "send");
    await statusServer.moveEstimateStatus("user-a", id, "reject", {
      reason: "Не тот объём",
    });

    expect(
      await statusServer.moveEstimateStatus("user-a", id, "reopen"),
    ).toMatchObject({ applied: true, status: "draft" });
    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "draft",
      rejectedAt: null,
      rejectionReason: null,
    });
  });

  it("archives without deleting and can come back to draft", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");

    expect(
      await statusServer.moveEstimateStatus("user-a", id, "archive"),
    ).toMatchObject({ applied: true, status: "archived" });
    expect(
      (await estimates.getEstimateForUser("user-a", id))?.archivedAt,
    ).toBeInstanceOf(Date);
    expect(await estimates.listEstimates("user-a")).toHaveLength(1);

    expect(
      await statusServer.moveEstimateStatus("user-a", id, "unarchive"),
    ).toMatchObject({ applied: true, status: "draft" });
    expect(
      (await estimates.getEstimateForUser("user-a", id))?.archivedAt,
    ).toBeNull();
  });

  it("answers a foreign or unknown estimate as not found", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const foreign = await estimates.createEstimate("user-b");

    expect(
      await statusServer.moveEstimateStatus("user-a", foreign, "send"),
    ).toEqual({ applied: false, reason: "not_found" });
    expect(
      await statusServer.moveEstimateStatus("user-a", "missing", "send"),
    ).toEqual({ applied: false, reason: "not_found" });
    expect(
      await statusServer.applyPublicEstimateStatus("missing", "view"),
    ).toEqual({ applied: false, reason: "not_found" });
  });
});

describe("public estimate status moves", () => {
  it("lets a public action view and approve along the allowed path", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");

    await statusServer.moveEstimateStatus("user-a", id, "send");

    expect(
      await statusServer.applyPublicEstimateStatus(id, "approve"),
    ).toMatchObject({ applied: true, status: "approved" });
    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "approved",
    });
  });

  it("refuses owner-only events from the public API", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");

    expect(
      await statusServer.applyPublicEstimateStatus(
        id,
        "complete" as Parameters<
          typeof statusServer.applyPublicEstimateStatus
        >[1],
      ),
    ).toEqual({ applied: false, reason: "invalid_transition" });
    expect(await estimates.getEstimateForUser("user-a", id)).toMatchObject({
      status: "draft",
    });
  });

  it("does not approve an estimate that was never sent", async () => {
    await seedUser("user-a");
    const id = await estimates.createEstimate("user-a");

    expect(await statusServer.applyPublicEstimateStatus(id, "approve")).toEqual(
      { applied: false, reason: "invalid_transition" },
    );
  });
});

describe("estimate copies", () => {
  it("copies an approved estimate as a fresh draft without its timestamps", async () => {
    await seedUser("user-a");
    const source = await estimates.createEstimate("user-a");
    await statusServer.moveEstimateStatus("user-a", source, "send");
    await statusServer.moveEstimateStatus("user-a", source, "approve");

    const copyId = await estimates.duplicateEstimate("user-a", source);

    expect(copyId).not.toBeNull();
    expect(await estimates.getEstimateForUser("user-a", copyId!)).toMatchObject(
      {
        status: "draft",
        sentAt: null,
        viewedAt: null,
        approvedAt: null,
        archivedAt: null,
        rejectionReason: null,
      },
    );
  });
});
