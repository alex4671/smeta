import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, gt, inArray, lte, or, sql } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import { productEvent } from "../db/analytics-schema";
import { estimateAct } from "../db/acts-schema";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import {
  webhookCursor,
  webhookDelivery,
  webhookEndpoint,
} from "../db/integrations-schema";
import { estimatePayment } from "../db/payments-schema";
import { normalizeEstimateStatus } from "../estimates/status";
import { estimateTotalSql } from "../estimates/total-sql";
import {
  endpointSubscribes,
  formatWebhookEvents,
  nextWebhookAttemptAt,
  normalizeWebhookEvents,
  serializeWebhookPayload,
  webhookDeliverySucceeded,
  webhookSignatureHeader,
  WEBHOOK_API_VERSION,
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
  type WebhookActSnapshot,
  type WebhookDeliveryState,
  type WebhookEventType,
  type WebhookPayload,
  type WebhookPaymentSnapshot,
} from "./webhook";
import { parseWebhookUrl } from "./webhook-url";
import { generateWebhookSecret, signWebhookBody } from "./secrets.server";

/**
 * Webhook endpoints and the outbound delivery journal.
 *
 * Fan-out reads the same `product_event` stream the funnel dashboard uses.
 * A cursor table marks the last event that was fanned out; a new endpoint
 * therefore starts from the present and never receives history. The delivery
 * row is unique on endpoint plus event, so a crash between sending and moving
 * the cursor can replay the fan-out without sending a second delivery.
 *
 * Sending is at-least-once. The receiver's idempotency key is the delivery id
 * in `X-Smeta-Delivery`, which never changes across retries. A response is a
 * success only at 2xx; everything else is retried on the shared ladder until
 * the attempt budget is exhausted.
 */

const DELIVERY_TIMEOUT_MS = 10_000;
const RESPONSE_EXCERPT_MAX = 500;
const BATCH_SIZE = 25;
const CURSOR_ID = "global";

export function webhookLog(
  event: string,
  details: Record<string, unknown> = {},
): void {
  console.info(
    JSON.stringify({
      scope: "integrations",
      event,
      at: new Date().toISOString(),
      ...details,
    }),
  );
}

export type WebhookEndpointRow = {
  id: string;
  name: string;
  url: string;
  events: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type CreatedWebhookEndpoint = WebhookEndpointRow & { secret: string };

export type CreateEndpointResult =
  | { ok: true; endpoint: CreatedWebhookEndpoint }
  | { ok: false; error: string };

export async function listWebhookEndpoints(
  userId: string,
): Promise<WebhookEndpointRow[]> {
  const rows = await db
    .select({
      id: webhookEndpoint.id,
      name: webhookEndpoint.name,
      url: webhookEndpoint.url,
      events: webhookEndpoint.events,
      active: webhookEndpoint.active,
      createdAt: webhookEndpoint.createdAt,
      updatedAt: webhookEndpoint.updatedAt,
    })
    .from(webhookEndpoint)
    .where(eq(webhookEndpoint.userId, userId))
    .orderBy(desc(webhookEndpoint.createdAt), asc(webhookEndpoint.id));

  return rows;
}

export async function createWebhookEndpoint(
  userId: string,
  input: { name: string; url: string; events: readonly string[] },
): Promise<CreateEndpointResult> {
  const entitlements = await getEntitlements(userId);

  if (!entitlements.features.api) {
    return {
      ok: false,
      error:
        "Webhook входит в тариф «Бригада». Оформите его, чтобы подключить приёмник.",
    };
  }

  const name = input.name.trim();

  if (name.length === 0) {
    return { ok: false, error: "Укажите название приёмника." };
  }

  if (name.length > 100) {
    return { ok: false, error: "Название не длиннее 100 символов." };
  }

  const parsedUrl = parseWebhookUrl(input.url);

  if (!parsedUrl.ok) return { ok: false, error: parsedUrl.error };

  // The endpoint exists from this moment; without the bookmark, the first
  // scheduler tick would set it after the endpoint and silently drop the
  // events in between.
  await initializeWebhookCursor(new Date());

  const events = normalizeWebhookEvents(input.events);
  const secret = generateWebhookSecret();
  const id = randomUUID();
  const now = new Date();

  await db
    .insert(webhookEndpoint)
    .values({
      id,
      userId,
      name,
      url: parsedUrl.url,
      secret,
      events: formatWebhookEvents(events),
      active: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  webhookLog("webhook.endpoint.created", {
    userId,
    endpointId: id,
    events: events === "*" ? "*" : events.join(","),
  });

  return {
    ok: true,
    endpoint: {
      id,
      name,
      url: parsedUrl.url,
      events: formatWebhookEvents(events),
      active: true,
      createdAt: now,
      updatedAt: now,
      secret,
    },
  };
}

export async function setWebhookEndpointActive(
  userId: string,
  endpointId: string,
  active: boolean,
): Promise<boolean> {
  const result = await db
    .update(webhookEndpoint)
    .set({ active })
    .where(
      and(
        eq(webhookEndpoint.id, endpointId),
        eq(webhookEndpoint.userId, userId),
      ),
    )
    .run();

  return result.changes > 0;
}

/** Rotate the signing secret; the caller shows it once, exactly like create. */
export async function rotateWebhookSecret(
  userId: string,
  endpointId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: webhookEndpoint.id })
    .from(webhookEndpoint)
    .where(
      and(
        eq(webhookEndpoint.id, endpointId),
        eq(webhookEndpoint.userId, userId),
      ),
    )
    .limit(1);

  if (!row) return null;

  const secret = generateWebhookSecret();

  await db
    .update(webhookEndpoint)
    .set({ secret })
    .where(eq(webhookEndpoint.id, endpointId))
    .run();

  webhookLog("webhook.endpoint.secret_rotated", {
    userId,
    endpointId,
  });

  return secret;
}

export type WebhookDeliveryRow = {
  id: string;
  endpointId: string;
  endpointName: string;
  eventName: string;
  state: WebhookDeliveryState;
  attempts: number;
  responseStatus: number | null;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
};

export async function listWebhookDeliveries(
  userId: string,
  limit = 25,
): Promise<WebhookDeliveryRow[]> {
  const rows = await db
    .select({
      id: webhookDelivery.id,
      endpointId: webhookDelivery.endpointId,
      endpointName: webhookEndpoint.name,
      eventName: webhookDelivery.eventName,
      state: webhookDelivery.state,
      attempts: webhookDelivery.attempts,
      responseStatus: webhookDelivery.responseStatus,
      lastError: webhookDelivery.lastError,
      createdAt: webhookDelivery.createdAt,
      deliveredAt: webhookDelivery.deliveredAt,
    })
    .from(webhookDelivery)
    .innerJoin(
      webhookEndpoint,
      eq(webhookEndpoint.id, webhookDelivery.endpointId),
    )
    .where(eq(webhookDelivery.userId, userId))
    .orderBy(desc(webhookDelivery.createdAt), desc(webhookDelivery.id))
    .limit(limit);

  return rows.map((row) => ({
    ...row,
    state: row.state as WebhookDeliveryState,
  }));
}

/* -------------------------------------------------------------------------- */
/* Payload snapshot                                                           */
/* -------------------------------------------------------------------------- */

async function estimateSnapshot(
  userId: string,
  estimateId: string,
): Promise<WebhookPayload["data"]["estimate"]> {
  const [row] = await db
    .select({
      id: estimate.id,
      title: estimate.title,
      number: estimate.number,
      status: estimate.status,
      clientId: estimate.clientId,
      objectId: estimate.objectId,
      clientName: estimate.clientName,
      clientPhone: estimate.clientPhone,
      objectName: estimate.objectName,
      address: estimate.address,
      createdAt: estimate.createdAt,
      updatedAt: estimate.updatedAt,
      totalMinor: estimateTotalSql,
    })
    .from(estimate)
    .leftJoin(estimateSection, eq(estimateSection.estimateId, estimate.id))
    .leftJoin(estimateItem, eq(estimateItem.sectionId, estimateSection.id))
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .groupBy(estimate.id)
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    title: row.title,
    number: row.number,
    status: normalizeEstimateStatus(row.status),
    clientId: row.clientId,
    objectId: row.objectId,
    clientName: row.clientName,
    clientPhone: row.clientPhone,
    objectName: row.objectName,
    address: row.address,
    totalMinor: Number(row.totalMinor ?? 0),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function idAfterPrefix(value: string, prefix: string): string | null {
  return value.startsWith(prefix) ? value.slice(prefix.length) : null;
}

async function paymentSnapshot(
  userId: string,
  eventId: string,
): Promise<WebhookPaymentSnapshot | null> {
  const paymentId = idAfterPrefix(eventId, "estimate.payment:");

  if (!paymentId) return null;

  const [row] = await db
    .select({
      id: estimatePayment.id,
      amountMinor: estimatePayment.amountMinor,
      paidAt: estimatePayment.paidAt,
      method: estimatePayment.method,
      status: estimatePayment.status,
      provider: estimatePayment.provider,
    })
    .from(estimatePayment)
    .where(
      and(
        eq(estimatePayment.id, paymentId),
        eq(estimatePayment.userId, userId),
      ),
    )
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    amountMinor: row.amountMinor,
    paidAt: row.paidAt.toISOString(),
    method: row.method,
    status: row.status,
    provider: row.provider,
  };
}

async function actSnapshot(
  userId: string,
  eventId: string,
): Promise<WebhookActSnapshot | null> {
  const actId = idAfterPrefix(eventId, "estimate.act:");

  if (!actId) return null;

  const [row] = await db
    .select({
      id: estimateAct.id,
      number: estimateAct.number,
      documentDate: estimateAct.documentDate,
      periodStart: estimateAct.periodStart,
      periodEnd: estimateAct.periodEnd,
      amountMinor: estimateAct.amountMinor,
      percentBasisPoints: estimateAct.percentBasisPoints,
    })
    .from(estimateAct)
    .where(and(eq(estimateAct.id, actId), eq(estimateAct.userId, userId)))
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate.toISOString(),
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    amountMinor: row.amountMinor,
    percentBasisPoints: row.percentBasisPoints,
  };
}

export async function buildWebhookPayload(event: {
  id: string;
  name: string;
  userId: string;
  estimateId: string | null;
  occurredAt: Date;
}): Promise<WebhookPayload> {
  const estimateRow = event.estimateId
    ? await estimateSnapshot(event.userId, event.estimateId)
    : null;
  const data: WebhookPayload["data"] = { estimate: estimateRow };

  if (event.name === "estimate.payment_received") {
    data.payment = await paymentSnapshot(event.userId, event.id);
  }

  if (event.name === "estimate.act_issued") {
    data.act = await actSnapshot(event.userId, event.id);
  }

  return {
    id: event.id,
    type: event.name as WebhookEventType,
    occurredAt: event.occurredAt.toISOString(),
    apiVersion: WEBHOOK_API_VERSION,
    data,
  };
}

/* -------------------------------------------------------------------------- */
/* Fan-out                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Start the bookmark at a known moment. The scheduler calls it at boot and an
 * endpoint calls it when it is created, so an event that happens after the
 * endpoint exists is delivered and history before it is not.
 */
export async function initializeWebhookCursor(
  now: Date = new Date(),
): Promise<void> {
  await db
    .insert(webhookCursor)
    .values({
      id: CURSOR_ID,
      lastOccurredAt: now,
      lastEventId: "",
      updatedAt: now,
    })
    .onConflictDoNothing()
    .run();
}

async function readCursor(): Promise<{
  lastOccurredAt: Date;
  lastEventId: string;
} | null> {
  const [row] = await db
    .select({
      lastOccurredAt: webhookCursor.lastOccurredAt,
      lastEventId: webhookCursor.lastEventId,
    })
    .from(webhookCursor)
    .where(eq(webhookCursor.id, CURSOR_ID))
    .limit(1);

  return row ?? null;
}

type EndpointCacheEntry = {
  id: string;
  events: string;
};

/** The owners among `userIds` whose current plan still includes the API. */
async function usersWithApiCapability(
  userIds: readonly string[],
): Promise<Set<string>> {
  const allowed = new Set<string>();

  await Promise.all(
    [...new Set(userIds)].map(async (userId) => {
      const entitlements = await getEntitlements(userId);

      if (entitlements.features.api) allowed.add(userId);
    }),
  );

  return allowed;
}

async function activeEndpointsByUser(
  userIds: readonly string[],
): Promise<Map<string, EndpointCacheEntry[]>> {
  const byUser = new Map<string, EndpointCacheEntry[]>();

  if (userIds.length === 0) return byUser;

  // A downgrade stops fan-out immediately: the endpoint stays configured but
  // no new delivery is queued for an owner without the `api` capability.
  const allowed = await usersWithApiCapability(userIds);
  const rows = await db
    .select({
      id: webhookEndpoint.id,
      userId: webhookEndpoint.userId,
      events: webhookEndpoint.events,
    })
    .from(webhookEndpoint)
    .where(
      and(
        eq(webhookEndpoint.active, true),
        inArray(webhookEndpoint.userId, [...userIds]),
      ),
    );

  for (const row of rows) {
    if (!allowed.has(row.userId)) continue;

    const list = byUser.get(row.userId) ?? [];
    list.push({ id: row.id, events: row.events });
    byUser.set(row.userId, list);
  }

  return byUser;
}

export type DispatchResult = {
  fannedOut: number;
  deliveries: number;
};

/**
 * Move the cursor over the next slice of product events and queue one
 * delivery per subscribed endpoint. The cursor advances even when an event
 * has no subscribers; otherwise an event nobody wanted would block the queue
 * forever.
 */
export async function dispatchProductEvents(
  now: Date = new Date(),
  batchSize = BATCH_SIZE,
): Promise<DispatchResult> {
  await initializeWebhookCursor(now);

  const cursor = await readCursor();

  if (!cursor) return { fannedOut: 0, deliveries: 0 };

  const events = await db
    .select({
      id: productEvent.id,
      name: productEvent.name,
      userId: productEvent.userId,
      estimateId: productEvent.estimateId,
      occurredAt: productEvent.occurredAt,
    })
    .from(productEvent)
    .where(
      or(
        gt(productEvent.occurredAt, cursor.lastOccurredAt),
        and(
          eq(productEvent.occurredAt, cursor.lastOccurredAt),
          gt(productEvent.id, cursor.lastEventId),
        ),
      ),
    )
    .orderBy(asc(productEvent.occurredAt), asc(productEvent.id))
    .limit(batchSize);

  if (events.length === 0) return { fannedOut: 0, deliveries: 0 };

  const byUser = await activeEndpointsByUser([
    ...new Set(events.map((event) => event.userId)),
  ]);
  let deliveries = 0;

  for (const event of events) {
    const endpoints = (byUser.get(event.userId) ?? []).filter((endpoint) =>
      endpointSubscribes(endpoint.events, event.name),
    );

    if (endpoints.length > 0) {
      const payload = await buildWebhookPayload(event);
      const body = serializeWebhookPayload(payload);

      for (const endpoint of endpoints) {
        const inserted = await db
          .insert(webhookDelivery)
          .values({
            id: randomUUID(),
            endpointId: endpoint.id,
            userId: event.userId,
            productEventId: event.id,
            eventName: event.name,
            payload: body,
            state: "pending",
            attempts: 0,
            nextAttemptAt: new Date(event.occurredAt),
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .run();

        if (inserted.changes > 0) deliveries += 1;
      }
    }

    // Advance after each event, not once at the end: a crash mid-slice must
    // not replay the events already fanned out or skip the rest.
    await db
      .update(webhookCursor)
      .set({
        lastOccurredAt: event.occurredAt,
        lastEventId: event.id,
        updatedAt: now,
      })
      .where(eq(webhookCursor.id, CURSOR_ID))
      .run();
  }

  if (deliveries > 0) {
    webhookLog("webhook.events.fanned_out", {
      events: events.length,
      deliveries,
    });
  }

  return { fannedOut: events.length, deliveries };
}

/* -------------------------------------------------------------------------- */
/* Sending                                                                    */
/* -------------------------------------------------------------------------- */

export type WebhookTransportRequest = {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
};

export type WebhookTransportResult = {
  status: number | null;
  bodyExcerpt: string | null;
  error: string | null;
};

export type WebhookTransport = (
  request: WebhookTransportRequest,
) => Promise<WebhookTransportResult>;

/** The real transport: fetch with a timeout, body drained and bounded. */
export const fetchWebhookTransport: WebhookTransport = async (request) => {
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: "manual",
      signal: AbortSignal.timeout(request.timeoutMs),
    });
    let excerpt: string | null = null;

    try {
      const text = await response.text();
      excerpt = text.slice(0, RESPONSE_EXCERPT_MAX);
    } catch {
      excerpt = null;
    }

    return { status: response.status, bodyExcerpt: excerpt, error: null };
  } catch (error) {
    return {
      status: null,
      bodyExcerpt: null,
      error: error instanceof Error ? error.name : "network_error",
    };
  }
};

type ClaimedDelivery = typeof webhookDelivery.$inferSelect;

async function claimDelivery(
  deliveryId: string,
  now: Date,
  claimToken: string,
): Promise<ClaimedDelivery | null> {
  const [row] = await db
    .update(webhookDelivery)
    .set({
      state: "claimed",
      claimToken,
      claimedAt: now,
      leaseUntil: new Date(now.getTime() + 2 * 60_000),
      attempts: sql`${webhookDelivery.attempts} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(webhookDelivery.id, deliveryId),
        or(
          and(
            inArray(webhookDelivery.state, ["pending", "failed"]),
            lte(webhookDelivery.nextAttemptAt, now),
          ),
          and(
            eq(webhookDelivery.state, "claimed"),
            lte(webhookDelivery.leaseUntil, now),
          ),
        ),
      ),
    )
    .returning();

  return row ?? null;
}

async function finishDelivery(
  delivery: ClaimedDelivery,
  outcome: WebhookTransportResult,
  now: Date,
): Promise<void> {
  const success = webhookDeliverySucceeded(outcome.status);

  if (success) {
    await db
      .update(webhookDelivery)
      .set({
        state: "sent",
        responseStatus: outcome.status,
        responseExcerpt: outcome.bodyExcerpt,
        lastError: null,
        nextAttemptAt: null,
        claimToken: null,
        claimedAt: null,
        leaseUntil: null,
        deliveredAt: now,
        updatedAt: now,
      })
      .where(eq(webhookDelivery.id, delivery.id))
      .run();
    return;
  }

  const exhausted = delivery.attempts >= WEBHOOK_MAX_ATTEMPTS;

  await db
    .update(webhookDelivery)
    .set({
      state: "failed",
      responseStatus: outcome.status,
      responseExcerpt: outcome.bodyExcerpt,
      lastError: outcome.error ?? "http_" + String(outcome.status ?? "error"),
      nextAttemptAt: exhausted
        ? null
        : nextWebhookAttemptAt(delivery.attempts, now),
      claimToken: null,
      claimedAt: null,
      leaseUntil: null,
      updatedAt: now,
    })
    .where(eq(webhookDelivery.id, delivery.id))
    .run();
}

export type SendResult = {
  scanned: number;
  sent: number;
  failed: number;
  skipped: number;
};

type DeliveryWithEndpoint = {
  delivery: typeof webhookDelivery.$inferSelect;
  endpoint: {
    id: string;
    url: string;
    secret: string;
    active: boolean;
    userId: string;
  };
};

/** One send pass. A disabled endpoint skips what it queued, it does not post. */
export async function sendDueWebhookDeliveries(
  now: Date = new Date(),
  transport: WebhookTransport = fetchWebhookTransport,
  batchSize = BATCH_SIZE,
): Promise<SendResult> {
  const result: SendResult = { scanned: 0, sent: 0, failed: 0, skipped: 0 };

  const candidates: DeliveryWithEndpoint[] = await db
    .select({
      delivery: webhookDelivery,
      endpoint: {
        id: webhookEndpoint.id,
        url: webhookEndpoint.url,
        secret: webhookEndpoint.secret,
        active: webhookEndpoint.active,
        userId: webhookEndpoint.userId,
      },
    })
    .from(webhookDelivery)
    .innerJoin(
      webhookEndpoint,
      eq(webhookEndpoint.id, webhookDelivery.endpointId),
    )
    .where(
      or(
        and(
          inArray(webhookDelivery.state, ["pending", "failed"]),
          lte(webhookDelivery.nextAttemptAt, now),
        ),
        and(
          eq(webhookDelivery.state, "claimed"),
          lte(webhookDelivery.leaseUntil, now),
        ),
      ),
    )
    .orderBy(asc(webhookDelivery.nextAttemptAt), asc(webhookDelivery.createdAt))
    .limit(batchSize);

  const entitlementCache = new Map<string, boolean>();

  for (const candidate of candidates) {
    result.scanned += 1;

    let allowed = entitlementCache.get(candidate.endpoint.userId);

    if (allowed === undefined) {
      allowed = (await getEntitlements(candidate.endpoint.userId)).features.api;
      entitlementCache.set(candidate.endpoint.userId, allowed);
    }

    if (!allowed) {
      await db
        .update(webhookDelivery)
        .set({
          state: "skipped",
          lastError: "plan_required",
          nextAttemptAt: null,
          updatedAt: now,
        })
        .where(eq(webhookDelivery.id, candidate.delivery.id))
        .run();
      result.skipped += 1;
      continue;
    }

    if (!candidate.endpoint.active) {
      await db
        .update(webhookDelivery)
        .set({
          state: "skipped",
          lastError: "endpoint_disabled",
          nextAttemptAt: null,
          updatedAt: now,
        })
        .where(eq(webhookDelivery.id, candidate.delivery.id))
        .run();
      result.skipped += 1;
      continue;
    }

    const claimed = await claimDelivery(
      candidate.delivery.id,
      now,
      randomUUID(),
    );

    if (!claimed) continue;

    const timestampSeconds = Math.floor(now.getTime() / 1_000);
    const signature = signWebhookBody(
      candidate.endpoint.secret,
      timestampSeconds,
      claimed.payload,
    );

    let outcome: WebhookTransportResult;

    try {
      outcome = await transport({
        url: candidate.endpoint.url,
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          "user-agent": "Smeta-Webhooks/1",
          [WEBHOOK_SIGNATURE_HEADER]: webhookSignatureHeader(
            timestampSeconds,
            signature,
          ),
          [WEBHOOK_TIMESTAMP_HEADER]: String(timestampSeconds),
          [WEBHOOK_EVENT_HEADER]: claimed.eventName,
          [WEBHOOK_DELIVERY_HEADER]: claimed.id,
          "idempotency-key": claimed.id,
        },
        body: claimed.payload,
        timeoutMs: DELIVERY_TIMEOUT_MS,
      });
    } catch (error) {
      outcome = {
        status: null,
        bodyExcerpt: null,
        error: error instanceof Error ? error.name : "transport_error",
      };
    }

    await finishDelivery(claimed, outcome, now);

    if (webhookDeliverySucceeded(outcome.status)) {
      result.sent += 1;
      webhookLog("webhook.delivery.sent", {
        deliveryId: claimed.id,
        endpointId: candidate.endpoint.id,
        event: claimed.eventName,
        status: outcome.status,
      });
    } else {
      result.failed += 1;
      webhookLog("webhook.delivery.failed", {
        deliveryId: claimed.id,
        endpointId: candidate.endpoint.id,
        event: claimed.eventName,
        status: outcome.status,
        reason: outcome.error ?? "http",
        attempts: claimed.attempts,
      });
    }
  }

  return result;
}

export type WebhookTickResult = {
  fannedOut: number;
  queued: number;
  scanned: number;
  sent: number;
  failed: number;
  skipped: number;
};

/** One tick: fan out new events, then send everything that is due. */
export async function runWebhookTick(
  options: {
    now?: Date;
    transport?: WebhookTransport;
    dispatchBatch?: number;
    sendBatch?: number;
  } = {},
): Promise<WebhookTickResult> {
  const now = options.now ?? new Date();
  const dispatched = await dispatchProductEvents(now, options.dispatchBatch);
  const sent = await sendDueWebhookDeliveries(
    now,
    options.transport,
    options.sendBatch,
  );

  return {
    fannedOut: dispatched.fannedOut,
    queued: dispatched.deliveries,
    ...sent,
  };
}

/** Test-only: clear the bookmark so a suite starts from a known state. */
export async function resetWebhookCursor(): Promise<void> {
  await db.delete(webhookCursor);
}
