import { createHash, randomUUID } from "node:crypto";

import { count, desc, eq } from "drizzle-orm";

import { clientIp } from "../auth/rate-limit.server";
import { db } from "../db/db.server";
import { shareView } from "../db/estimates-schema";
import { ownsEstimate } from "./estimates.server";
import { resolveShareSecret } from "./share-link";
import { boundedShareText } from "./share-view";

/**
 * View events for a public share link.
 *
 * A view is written when the customer's page loader resolves a live link.
 * The row keeps only what the spec allows: the moment, the referrer, the user
 * agent and a salted hash of the address. The raw address never reaches the
 * database, and the aggregate is derived from the rows, so there is no mutable
 * counter to drift or reset. A failed write must never take the page down: the
 * public document is more important than its analytics.
 */

/** A header-sized bound; a hostile client cannot store a huge string. */
const SHARE_VIEW_TEXT_MAX = 512;
const IP_HASH_CONTEXT = "smeta-share-view:";

/**
 * A stable, non-reversible fingerprint of the visitor's address. It is salted
 * with the share secret, so a leaked database alone cannot be used to test
 * guessed addresses. An unknown address stores null instead of a hash of the
 * literal string "unknown".
 */
export function hashShareIp(
  ip: string,
  secret = resolveShareSecret(),
): string | null {
  const trimmed = ip.trim();

  if (trimmed.length === 0 || trimmed === "unknown") return null;

  return createHash("sha256")
    .update(IP_HASH_CONTEXT + secret + "\n" + trimmed)
    .digest("hex");
}

export type RecordShareViewInput = {
  estimateId: string;
  request: Request;
  /** The server's clock; a parameter so a test can pin the moment. */
  now?: Date;
};

/** Write one opening. Returns false when analytics could not be stored. */
export async function recordShareView(
  input: RecordShareViewInput,
): Promise<boolean> {
  try {
    await db.insert(shareView).values({
      id: randomUUID(),
      estimateId: input.estimateId,
      viewedAt: input.now ?? new Date(),
      referrer: boundedShareText(
        input.request.headers.get("referer"),
        SHARE_VIEW_TEXT_MAX,
      ),
      userAgent: boundedShareText(
        input.request.headers.get("user-agent"),
        SHARE_VIEW_TEXT_MAX,
      ),
      ipHash: hashShareIp(clientIp(input.request)),
    });

    return true;
  } catch {
    // Analytics is best-effort. The caller has already resolved the link.
    return false;
  }
}

export type ShareViewSummary = {
  count: number;
  firstViewedAt: Date | null;
  lastViewedAt: Date | null;
};

/**
 * The owner's aggregate: how many times the link was opened, and the first and
 * last opening. A foreign or missing estimate is null, matching the editor's
 * one 404.
 */
export async function getShareViewSummary(
  userId: string,
  estimateId: string,
): Promise<ShareViewSummary | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const [total] = await db
    .select({ value: count() })
    .from(shareView)
    .where(eq(shareView.estimateId, estimateId));
  const [last] = await db
    .select({ viewedAt: shareView.viewedAt })
    .from(shareView)
    .where(eq(shareView.estimateId, estimateId))
    .orderBy(desc(shareView.viewedAt))
    .limit(1);
  const [first] = await db
    .select({ viewedAt: shareView.viewedAt })
    .from(shareView)
    .where(eq(shareView.estimateId, estimateId))
    .orderBy(shareView.viewedAt)
    .limit(1);

  return {
    count: total?.value ?? 0,
    firstViewedAt: first?.viewedAt ?? null,
    lastViewedAt: last?.viewedAt ?? null,
  };
}
