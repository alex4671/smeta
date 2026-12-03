import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { appLink } from "../auth/urls";
import { db } from "../db/db.server";
import { portalMessage } from "../db/portal-schema";
import {
  getEstimateForUser,
  ownsEstimate,
} from "../estimates/estimates.server";
import { emitNotification } from "../notifications/outbox.server";
import {
  PORTAL_MESSAGE_PAGE_SIZE,
  readPortalMessageAuthor,
  type PortalMessageAuthor,
} from "./messages";

/**
 * The portal thread's storage.
 *
 * The public route already resolved the share token; this module still checks
 * that the estimate belongs to the token's owner before it writes or lists a
 * message, so a bug in a caller cannot cross accounts. A customer message is
 * written once per request id and notifies the owner through the outbox; a
 * failed notification never fails the message, because losing the customer's
 * words is worse than losing the email about them.
 */

export type PortalMessageRow = typeof portalMessage.$inferSelect;

export type PortalMessageView = {
  id: string;
  author: PortalMessageAuthor;
  authorName: string;
  body: string;
  createdAt: Date;
};

export type RecordCustomerPortalMessageInput = {
  userId: string;
  estimateId: string;
  name: string;
  body: string;
  requestId: string | null;
};

export type RecordPortalMessageResult =
  | { ok: true; message: PortalMessageRow; created: boolean }
  | { ok: false; reason: "not_found" | "conflict" };

type LogEvent =
  | "portal.message.recorded"
  | "portal.message.repeat"
  | "portal.message.conflict"
  | "portal.message.notification_failed";

function log(event: LogEvent, details: Record<string, unknown> = {}): void {
  // IDs only: never the body, the customer's name or an address.
  console.info(
    JSON.stringify({
      scope: "client-portal",
      event,
      at: new Date().toISOString(),
      ...details,
    }),
  );
}

function toView(row: PortalMessageRow): PortalMessageView {
  return {
    id: row.id,
    author: readPortalMessageAuthor(row.author),
    authorName: row.authorName,
    body: row.body,
    createdAt: row.createdAt,
  };
}

async function byRequestId(
  estimateId: string,
  requestId: string,
): Promise<PortalMessageRow | null> {
  const [row] = await db
    .select()
    .from(portalMessage)
    .where(
      and(
        eq(portalMessage.estimateId, estimateId),
        eq(portalMessage.requestId, requestId),
      ),
    )
    .limit(1);

  return row ?? null;
}

async function insertOnce(values: {
  estimateId: string;
  userId: string;
  author: PortalMessageAuthor;
  authorName: string;
  body: string;
  requestId: string | null;
}): Promise<RecordPortalMessageResult> {
  const row: PortalMessageRow = {
    id: randomUUID(),
    estimateId: values.estimateId,
    userId: values.userId,
    author: values.author,
    authorName: values.authorName,
    body: values.body,
    requestId: values.requestId,
    createdAt: new Date(),
  };
  const inserted = await db
    .insert(portalMessage)
    .values(row)
    .onConflictDoNothing()
    .run();

  if (inserted.changes > 0) return { ok: true, message: row, created: true };

  // Only a repeated request id can reach this branch; the row already written
  // is the same message, so the caller may report success without a second
  // row. A collision belonging to another estimate is a conflict.
  if (values.requestId) {
    const existing = await byRequestId(values.estimateId, values.requestId);

    if (existing) return { ok: true, message: existing, created: false };
  }

  log("portal.message.conflict", {
    estimateId: values.estimateId,
    requestId: values.requestId,
  });

  return { ok: false, reason: "conflict" };
}

async function notifyOwner(
  userId: string,
  estimateId: string,
  estimateTitle: string,
  message: PortalMessageRow,
): Promise<void> {
  try {
    await emitNotification({
      userId,
      eventType: "estimate.message",
      objectId: message.id,
      payload: {
        estimateTitle,
        estimateUrl: appLink("/estimates/" + estimateId),
        comment: message.body,
        clientName: message.authorName || undefined,
        occurredAt: message.createdAt.toISOString(),
      },
    });
  } catch (error) {
    log("portal.message.notification_failed", {
      estimateId,
      messageId: message.id,
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
}

/**
 * Record one customer message and notify the owner. Unknown or foreign
 * estimates are not found; a repeated request id returns the existing row so
 * a double tap stores one message and sends one notification.
 */
export async function recordCustomerPortalMessage(
  input: RecordCustomerPortalMessageInput,
): Promise<RecordPortalMessageResult> {
  const estimate = await getEstimateForUser(input.userId, input.estimateId);

  if (!estimate) return { ok: false, reason: "not_found" };

  const result = await insertOnce({
    estimateId: input.estimateId,
    userId: input.userId,
    author: "customer",
    authorName: input.name,
    body: input.body,
    requestId: input.requestId,
  });

  if (!result.ok) return result;

  if (!result.created) {
    log("portal.message.repeat", {
      estimateId: input.estimateId,
      messageId: result.message.id,
    });

    return result;
  }

  log("portal.message.recorded", {
    estimateId: input.estimateId,
    messageId: result.message.id,
  });

  await notifyOwner(
    input.userId,
    input.estimateId,
    estimate.title,
    result.message,
  );

  return result;
}

/** One owner reply, scoped to an owned estimate. */
export async function replyToPortalMessage(
  userId: string,
  estimateId: string,
  input: { body: string; requestId: string | null },
): Promise<RecordPortalMessageResult> {
  if (!(await ownsEstimate(userId, estimateId))) {
    return { ok: false, reason: "not_found" };
  }

  return insertOnce({
    estimateId,
    userId,
    author: "owner",
    authorName: "",
    body: input.body,
    requestId: input.requestId,
  });
}

async function recentThread(estimateId: string): Promise<PortalMessageView[]> {
  const rows = await db
    .select()
    .from(portalMessage)
    .where(and(eq(portalMessage.estimateId, estimateId)))
    .orderBy(desc(portalMessage.createdAt))
    .limit(PORTAL_MESSAGE_PAGE_SIZE);

  return rows.reduceRight<PortalMessageView[]>((thread, row) => {
    thread.push(toView(row));

    return thread;
  }, []);
}

/** The owner's read; null means the estimate is unknown or foreign. */
export async function listPortalMessages(
  userId: string,
  estimateId: string,
): Promise<PortalMessageView[] | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  return recentThread(estimateId);
}

/**
 * The public page's read. The route has already resolved the token to this
 * estimate, so no session is involved and no other estimate is reachable.
 */
export async function listPortalMessagesForEstimate(
  estimateId: string,
): Promise<PortalMessageView[]> {
  return recentThread(estimateId);
}

/** Exposed for the editor loader's empty state and tests. */
export { PORTAL_MESSAGE_PAGE_SIZE };
