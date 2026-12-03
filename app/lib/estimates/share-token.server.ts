import { createHash, timingSafeEqual } from "node:crypto";

import { and, eq, gt, isNull, or } from "drizzle-orm";

import { db } from "../db/db.server";
import { estimate, shareLink } from "../db/estimates-schema";
import { ownsEstimate } from "./estimates.server";
import {
  createShareLinkId,
  parseShareToken,
  signShareToken,
  verifyShareSignature,
} from "./share-link";

/**
 * Public share links for estimates.
 *
 * A v2 token is `v2.<row id>.<HMAC>`: the row id is stored, the signature is
 * checked against the server secret, and the full URL can be rebuilt on every
 * download. That is what lets a re-downloaded PDF carry the same QR without
 * storing a bearer token. A legacy hash-only token still resolves through its
 * SHA-256 hash; it cannot be reconstructed, so its PDF has no QR until the
 * owner reissues the link. Revocation keeps the row and stamps `revokedAt`;
 * the partial unique index permits one active link per estimate.
 */

export type IssuedShareLink = {
  id: string;
  token: string;
  createdAt: Date;
  expiresAt: Date | null;
};

export type ShareLinkPurpose = "all" | "view" | "approval" | "payment";

export type ResolvedShareLink = {
  estimateId: string;
  userId: string;
  purpose: ShareLinkPurpose;
};

export type ActiveShareLink = {
  id: string;
  /** Null for a legacy hash-only row: the token cannot be regenerated. */
  token: string | null;
  createdAt: Date;
};

export type ShareLinkStatus = {
  active: boolean;
  createdAt: Date | null;
};

/**
 * Everything the editor panel needs from one query: the active row, its
 * expiry and the reproducible token. Kept beside the older read helpers so the
 * PDF and the invoice routes keep their narrow shapes.
 */
export type ShareLinkDetails = {
  active: boolean;
  createdAt: Date | null;
  expiresAt: Date | null;
  token: string | null;
};

export type IssueShareLinkOptions = {
  /** Null or omitted means the link does not expire on its own. */
  expiresAt?: Date | null;
  /**
   * What the link may be used for. "all" is the historic read/approve/pay
   * link and stays the default so an existing flow keeps working.
   */
  purpose?: ShareLinkPurpose;
};

/** A legacy base64url token of 32 random bytes is always 43 characters long. */
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function createShareToken(): string {
  return signShareToken(createShareLinkId());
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

function activeCondition() {
  return and(
    isNull(shareLink.revokedAt),
    or(isNull(shareLink.expiresAt), gt(shareLink.expiresAt, new Date())),
  );
}

/**
 * Issue a signed link, revoking the estimate's current active one first. The
 * returned token is reproducible from the row, so the caller may show it now
 * and later.
 */
export async function issueShareLink(
  userId: string,
  estimateId: string,
  options: IssueShareLinkOptions = {},
): Promise<IssuedShareLink | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const id = createShareLinkId();
  const token = signShareToken(id);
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
        id,
        estimateId,
        tokenHash,
        tokenFormat: "signed",
        purpose: options.purpose ?? "all",
        createdAt: now,
        expiresAt,
      })
      .run();
  });

  return { id, token, createdAt: now, expiresAt };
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
    .where(and(eq(shareLink.estimateId, estimateId), activeCondition()))
    .limit(1);

  return { active: Boolean(row), createdAt: row?.createdAt ?? null };
}

/**
 * The editor's one read: the active row, its expiry and its reproducible
 * token. Null means the estimate is unknown or belongs to somebody else. An
 * expired row is not active, so the panel offers a fresh link instead of
 * showing a dead address.
 */
export async function getShareLinkDetails(
  userId: string,
  estimateId: string,
): Promise<ShareLinkDetails | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const [row] = await db
    .select({
      id: shareLink.id,
      createdAt: shareLink.createdAt,
      expiresAt: shareLink.expiresAt,
      tokenFormat: shareLink.tokenFormat,
    })
    .from(shareLink)
    .where(and(eq(shareLink.estimateId, estimateId), activeCondition()))
    .limit(1);

  if (!row) {
    return { active: false, createdAt: null, expiresAt: null, token: null };
  }

  return {
    active: true,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    token: row.tokenFormat === "signed" ? signShareToken(row.id) : null,
  };
}

/**
 * The active link row and its reproducible token. This is the seam the PDF
 * uses: a signed row gives the same URL back after a restart; a legacy row
 * resolves at its old address but has no token to put in a new QR.
 */
export async function getActiveShareLink(
  estimateId: string,
): Promise<ActiveShareLink | null> {
  const [row] = await db
    .select({
      id: shareLink.id,
      createdAt: shareLink.createdAt,
      tokenFormat: shareLink.tokenFormat,
    })
    .from(shareLink)
    .where(and(eq(shareLink.estimateId, estimateId), activeCondition()))
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    token: row.tokenFormat === "signed" ? signShareToken(row.id) : null,
    createdAt: row.createdAt,
  };
}

async function resolveLegacyToken(
  token: string,
): Promise<ResolvedShareLink | null> {
  const tokenHash = hashShareToken(token);
  const [row] = await db
    .select({
      tokenHash: shareLink.tokenHash,
      estimateId: shareLink.estimateId,
      userId: estimate.userId,
      purpose: shareLink.purpose,
      expiresAt: shareLink.expiresAt,
    })
    .from(shareLink)
    .innerJoin(estimate, eq(shareLink.estimateId, estimate.id))
    .where(and(eq(shareLink.tokenHash, tokenHash), isNull(shareLink.revokedAt)))
    .limit(1);

  if (!row || !sameHash(row.tokenHash, tokenHash)) return null;

  if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()) {
    return null;
  }

  return {
    estimateId: row.estimateId,
    userId: row.userId,
    purpose: readShareLinkPurpose(row.purpose),
  };
}

async function resolveSignedToken(
  linkId: string,
  signature: string,
): Promise<ResolvedShareLink | null> {
  if (!verifyShareSignature(linkId, signature)) return null;

  const [row] = await db
    .select({
      estimateId: shareLink.estimateId,
      userId: estimate.userId,
      purpose: shareLink.purpose,
      expiresAt: shareLink.expiresAt,
    })
    .from(shareLink)
    .innerJoin(estimate, eq(shareLink.estimateId, estimate.id))
    .where(and(eq(shareLink.id, linkId), isNull(shareLink.revokedAt)))
    .limit(1);

  if (!row) return null;

  if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()) {
    return null;
  }

  return {
    estimateId: row.estimateId,
    userId: row.userId,
    purpose: readShareLinkPurpose(row.purpose),
  };
}

function readShareLinkPurpose(value: string): ShareLinkPurpose {
  return value === "view" || value === "approval" || value === "payment"
    ? value
    : "all";
}

/**
 * The token plus the link's purpose, for a caller that must check what the
 * link allows. Unknown, malformed, tampered and revoked tokens are all null.
 */
export async function resolveShareLinkDetails(
  token: unknown,
): Promise<ResolvedShareLink | null> {
  const parsed = parseShareToken(token);

  if (!parsed) return null;

  if (parsed.kind === "signed") {
    return resolveSignedToken(parsed.linkId, parsed.signature);
  }

  if (!SHARE_TOKEN_PATTERN.test(parsed.token)) return null;

  return resolveLegacyToken(parsed.token);
}

/**
 * Turn a token from the URL into its estimate and owner. Unknown, malformed,
 * tampered and revoked tokens are all null, so the route can answer one 404.
 * The purpose is deliberately not part of this historic shape; a caller that
 * needs it asks resolveShareLinkDetails.
 */
export async function resolveShareLink(
  token: unknown,
): Promise<{ estimateId: string; userId: string } | null> {
  const resolved = await resolveShareLinkDetails(token);

  return resolved
    ? { estimateId: resolved.estimateId, userId: resolved.userId }
    : null;
}
