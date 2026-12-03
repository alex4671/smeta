process.env.DATABASE_URL = ":memory:";

import { createHash } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let share: Share;

/** Independent of the module under test: the stored value must be this hash. */
function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function activeRows(estimateId: string) {
  const rows = await db.select().from(estimatesSchema.shareLink);

  return rows.filter(
    (row) => row.estimateId === estimateId && row.revokedAt === null,
  );
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  share = await import("../../app/lib/estimates/share-token.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
});

describe("share link token", () => {
  it("issues a signed v2 token and stores only its SHA-256 hash", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");

    const issued = await share.issueShareLink("user-a", estimateId);

    expect(issued).not.toBeNull();
    expect(issued!.token).toMatch(/^v2\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{23}$/);

    const rows = await db.select().from(estimatesSchema.shareLink);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(sha256(issued!.token));
    expect(rows[0]?.tokenHash).not.toBe(issued!.token);
    expect(rows[0]?.tokenFormat).toBe("signed");
    expect(rows[0]?.revokedAt).toBeNull();
  });

  it("lets the database enforce one active link per estimate", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");

    await share.issueShareLink("user-a", estimateId);

    expect(() =>
      db
        .insert(estimatesSchema.shareLink)
        .values({
          id: "second-active-link",
          estimateId,
          tokenHash: sha256("another-token"),
        })
        .run(),
    ).toThrow(/UNIQUE constraint failed/);
  });

  it("resolves an active token to the estimate and its owner", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const issued = await share.issueShareLink("user-a", estimateId);

    expect(await share.resolveShareLink(issued!.token)).toEqual({
      estimateId,
      userId: "user-a",
    });
  });

  it("resolves unknown, malformed and revoked tokens to null", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const issued = await share.issueShareLink("user-a", estimateId);

    expect(await share.resolveShareLink("unknown-token")).toBeNull();
    expect(await share.resolveShareLink("")).toBeNull();
    expect(await share.resolveShareLink("a".repeat(500))).toBeNull();
    expect(await share.resolveShareLink(issued!.token + "x")).toBeNull();

    await share.revokeShareLink("user-a", estimateId);

    expect(await share.resolveShareLink(issued!.token)).toBeNull();
  });

  it("keeps one active link per estimate and invalidates the old token on regenerate", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");

    const first = await share.issueShareLink("user-a", estimateId);
    const second = await share.regenerateShareLink("user-a", estimateId);

    expect(second!.token).not.toBe(first!.token);
    expect(await share.resolveShareLink(first!.token)).toBeNull();
    expect(await share.resolveShareLink(second!.token)).toEqual({
      estimateId,
      userId: "user-a",
    });

    const active = await activeRows(estimateId);
    expect(active).toHaveLength(1);
    expect(active[0]?.tokenHash).toBe(sha256(second!.token));
  });

  it("revokes only an owned estimate's link and reports its status", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const estimateId = await estimates.createEstimate("user-a");
    const issued = await share.issueShareLink("user-a", estimateId);

    expect(await share.getShareLinkStatus("user-a", estimateId)).toMatchObject({
      active: true,
    });
    expect(await share.getShareLinkStatus("user-b", estimateId)).toBeNull();
    expect(await share.getShareLinkStatus("user-a", "missing")).toBeNull();

    expect(await share.revokeShareLink("user-b", estimateId)).toBe(false);
    expect(await share.issueShareLink("user-b", estimateId)).toBeNull();
    expect(await share.regenerateShareLink("user-b", estimateId)).toBeNull();
    expect(await share.resolveShareLink(issued!.token)).not.toBeNull();

    expect(await share.revokeShareLink("user-a", estimateId)).toBe(true);
    expect(await share.getShareLinkStatus("user-a", estimateId)).toEqual({
      active: false,
      createdAt: null,
    });
  });
});
