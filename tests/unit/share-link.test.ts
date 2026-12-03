process.env.DATABASE_URL = ":memory:";

import { createHash } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type ShareLink = typeof import("../../app/lib/estimates/share-link");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let share: Share;
let shareLink: ShareLink;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  share = await import("../../app/lib/estimates/share-token.server");
  shareLink = await import("../../app/lib/estimates/share-link");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
});

describe("signed share token", () => {
  it("signs a 16-character link id into a 43-character v2 token", () => {
    const id = "A".repeat(16);
    const token = shareLink.signShareToken(id);

    expect(token).toMatch(/^v2\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{23}$/);
    expect(token).toHaveLength(43);
    expect(shareLink.parseShareToken(token)).toEqual({
      kind: "signed",
      linkId: id,
      signature: token.split(".")[2],
    });
  });

  it("recognises a legacy 43-character token and rejects malformed input", () => {
    const legacy = "b".repeat(43);

    expect(shareLink.parseShareToken(legacy)).toEqual({
      kind: "legacy",
      token: legacy,
    });
    expect(shareLink.parseShareToken("v2.short")).toBeNull();
    expect(shareLink.parseShareToken("a".repeat(500))).toBeNull();
    expect(shareLink.parseShareToken("")).toBeNull();
    expect(shareLink.parseShareToken(null)).toBeNull();
  });

  it("does not accept a token signed with another secret", () => {
    const id = "C".repeat(16);
    const token = shareLink.signShareToken(id, "secret-one");
    const signature = token.split(".")[2];

    expect(shareLink.verifyShareSignature(id, signature, "secret-one")).toBe(
      true,
    );
    expect(shareLink.verifyShareSignature(id, signature, "secret-two")).toBe(
      false,
    );
  });
});

describe("reconstructible share links", () => {
  it("issues a signed link and can regenerate the same token from the row", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const issued = await share.issueShareLink("user-a", estimateId);

    expect(issued).not.toBeNull();
    expect(issued!.token).toHaveLength(43);
    expect(issued!.token.startsWith("v2.")).toBe(true);

    const active = await share.getActiveShareLink(estimateId);

    expect(active).toEqual({
      id: issued!.id,
      token: issued!.token,
      createdAt: issued!.createdAt,
    });
    expect(await share.resolveShareLink(issued!.token)).toEqual({
      estimateId,
      userId: "user-a",
    });

    const rows = await db.select().from(estimatesSchema.shareLink);

    expect(rows[0]?.tokenFormat).toBe("signed");
    expect(rows[0]?.tokenHash).toBe(sha256(issued!.token));
  });

  it("rejects a tampered signature and an unknown link id", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const issued = await share.issueShareLink("user-a", estimateId);
    const [version, id, signature] = issued!.token.split(".");
    const flipped = signature!.endsWith("A")
      ? signature!.slice(0, -1) + "B"
      : signature!.slice(0, -1) + "A";

    expect(
      await share.resolveShareLink([version, id, flipped].join(".")),
    ).toBeNull();
    expect(
      await share.resolveShareLink(shareLink.signShareToken("D".repeat(16))),
    ).toBeNull();
  });

  it("keeps an old hash-only link working but gives it no signed token", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const legacyToken = "e".repeat(43);

    await db.insert(estimatesSchema.shareLink).values({
      id: "legacy-link",
      estimateId,
      tokenHash: sha256(legacyToken),
      tokenFormat: "legacy",
    });

    expect(await share.resolveShareLink(legacyToken)).toEqual({
      estimateId,
      userId: "user-a",
    });
    expect(await share.getActiveShareLink(estimateId)).toMatchObject({
      id: "legacy-link",
      token: null,
    });
  });

  it("kills the reconstructed link after revoke or expiry", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const issued = await share.issueShareLink("user-a", estimateId);

    await share.revokeShareLink("user-a", estimateId);

    expect(await share.getActiveShareLink(estimateId)).toBeNull();
    expect(await share.resolveShareLink(issued!.token)).toBeNull();

    const expired = await share.issueShareLink("user-a", estimateId, {
      expiresAt: new Date(Date.now() - 1_000),
    });

    expect(await share.getActiveShareLink(estimateId)).toBeNull();
    expect(await share.resolveShareLink(expired!.token)).toBeNull();
  });

  it("replaces the link with a new signed token on regenerate", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const first = await share.issueShareLink("user-a", estimateId);
    const second = await share.regenerateShareLink("user-a", estimateId);

    expect(second!.id).not.toBe(first!.id);
    expect(second!.token).not.toBe(first!.token);
    expect(await share.resolveShareLink(first!.token)).toBeNull();
    expect(await share.resolveShareLink(second!.token)).not.toBeNull();
    expect((await share.getActiveShareLink(estimateId))?.token).toBe(
      second!.token,
    );
  });
});
