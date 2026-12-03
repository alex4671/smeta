import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { and, eq, isNull } from "drizzle-orm";

import { db } from "../db/db.server";
import { estimate, shareLink } from "../db/estimates-schema";
import { ownsEstimate } from "./estimates.server";

/**
 * Public share links for estimates.
 *
 * A link is a random 32-byte token. The database stores only its SHA-256 hash,
 * so a leaked database cannot be turned into working links and the full URL
 * can be shown exactly once, when it is issued. Revocation keeps the row and
 * stamps `revokedAt`; the partial unique index permits one active link per
 * estimate, and resolving a revoked or unknown token is the same null.
 */

export type IssuedShareLink = {
  token: string;
  createdAt: Date;
  expiresAt: Date | null;
};

export type ResolvedShareLink = {
  estimateId: string;
  userId: string;
};

export type ShareLinkStatus = {
  active: boolean;
  createdAt: Date | null;
};

export type IssueShareLinkOptions = {
  /** Null or omitted means the link does not expire on its own. */
  expiresAt?: Date | null;
};

/** A base64url token of 32 random bytes is always 43 characters long. */
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function createShareToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function sameHash(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");

  if (left.length !== right.length) return false;

  return timingSafeEqual(left, right);
}

/**
 * Issue a link, revoking the estimate's current active one first. The caller
 * must show the returned token immediately: it cannot be recovered later.
 */
export async function issueShareLink(
  userId: string,
  estimateId: string,
  options: IssueShareLinkOptions = {},
): Promise<IssuedShareLink | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const token = createShareToken();
  const tokenHash = hashShareToken(token);
  const now = new Date();
  const expiresAt = options.expiresAt ?? null;

  db.transaction((tx) => {
    tx.update(shareLink)
      .set({ revokedAt: now })
      .where(
        and(eq(shareLink.estimateId, estimateId), isNull(shareLink.revokedAt)),
      )
      .run();

    tx.insert(shareLink)
      .values({
        id: randomUUID(),
        estimateId,
        tokenHash,
        createdAt: now,
        expiresAt,
      })
      .run();
  });

  return { token, createdAt: now, expiresAt };
}

/** Replace the current link with a fresh one; the old token stops working. */
export async function regenerateShareLink(
  userId: string,
  estimateId: string,
  options: IssueShareLinkOptions = {},
): Promise<IssuedShareLink | null> {
  return issueShareLink(userId, estimateId, options);
}

/** Revoke every active link of an owned estimate. False means foreign or unknown. */
export async function revokeShareLink(
  userId: string,
  estimateId: string,
): Promise<boolean> {
  if (!(await ownsEstimate(userId, estimateId))) return false;

  await db
    .update(shareLink)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(shareLink.estimateId, estimateId), isNull(shareLink.revokedAt)),
    )
    .run();

  return true;
}

/**
 * The editor's read: whether an owned estimate has an active link. Null means
 * the estimate is unknown or belongs to somebody else.
 */
export async function getShareLinkStatus(
  userId: string,
  estimateId: string,
): Promise<ShareLinkStatus | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const [row] = await db
    .select({ createdAt: shareLink.createdAt })
    .from(shareLink)
    .where(
      and(eq(shareLink.estimateId, estimateId), isNull(shareLink.revokedAt)),
    )
    .limit(1);

  return { active: Boolean(row), createdAt: row?.createdAt ?? null };
}

/**
 * Turn a token from the URL into its estimate and owner. Unknown, malformed
 * and revoked tokens are all null, so the route can answer a single 404.
 */
export async function resolveShareLink(
  token: unknown,
): Promise<ResolvedShareLink | null> {
  if (typeof token !== "string" || !SHARE_TOKEN_PATTERN.test(token)) {
    return null;
  }

  const tokenHash = hashShareToken(token);
  const [row] = await db
    .select({
      tokenHash: shareLink.tokenHash,
      estimateId: shareLink.estimateId,
      userId: estimate.userId,
      expiresAt: shareLink.expiresAt,
    })
    .from(shareLink)
    .innerJoin(estimate, eq(shareLink.estimateId, estimate.id))
    .where(and(eq(shareLink.tokenHash, tokenHash), isNull(shareLink.revokedAt)))
    .limit(1);

  if (!row || !sameHash(row.tokenHash, tokenHash)) return null;

  // Expiry is checked on every read, so a link stops working without a job.
  if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()) {
    return null;
  }

  return { estimateId: row.estimateId, userId: row.userId };
}
