process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type {
  WebhookTransport,
  WebhookTransportRequest,
} from "../../app/lib/integrations/webhooks.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type IntegrationsSchema = typeof import("../../app/lib/db/integrations-schema");
type ApiKeys = typeof import("../../app/lib/integrations/api-keys.server");
type ApiHttp = typeof import("../../app/lib/integrations/api-http.server");
type Webhooks = typeof import("../../app/lib/integrations/webhooks.server");
type EstimatesRoute = typeof import("../../app/routes/api.v1.estimates");
type EstimateRoute = typeof import("../../app/routes/api.v1.estimates.$id");
type ClientsRoute = typeof import("../../app/routes/api.v1.clients");
type ClientRoute = typeof import("../../app/routes/api.v1.clients.$id");
type ObjectsRoute = typeof import("../../app/routes/api.v1.objects");
type ObjectRoute = typeof import("../../app/routes/api.v1.objects.$id");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let estimatesSchema: EstimatesSchema;
let integrationsSchema: IntegrationsSchema;
let apiKeys: ApiKeys;
let apiHttp: ApiHttp;
let webhooks: Webhooks;
let estimatesRoute: EstimatesRoute;
let estimateRoute: EstimateRoute;
let clientsRoute: ClientsRoute;
let clientRoute: ClientRoute;
let objectsRoute: ObjectsRoute;
let objectRoute: ObjectRoute;

const okTransport: WebhookTransport = async () => ({
  status: 200,
  bodyExcerpt: "ok",
  error: null,
});

const forbiddenTransport: WebhookTransport = async () => {
  throw new Error("must not be called");
};

const USER_A = "user-a";
const USER_B = "user-b";
// A real clock plus future-dated events: the endpoint's cursor is written
// from the wall clock, so a fixed past timestamp would make a seeded event
// look like history and silently skip it.
const NOW = new Date();

type RouteHandler = (args: unknown) => Promise<Response>;

// The route modules are imported after the throwaway database is migrated, so
// the handlers are reached through the module object at call time.
const estimatesLoader: RouteHandler = (args) =>
  (estimatesRoute.loader as unknown as RouteHandler)(args);
const estimatesAction: RouteHandler = (args) =>
  (estimatesRoute.action as unknown as RouteHandler)(args);
const estimateLoader: RouteHandler = (args) =>
  (estimateRoute.loader as unknown as RouteHandler)(args);
const clientsLoader: RouteHandler = (args) =>
  (clientsRoute.loader as unknown as RouteHandler)(args);
const clientsAction: RouteHandler = (args) =>
  (clientsRoute.action as unknown as RouteHandler)(args);
const clientAction: RouteHandler = (args) =>
  (clientRoute.action as unknown as RouteHandler)(args);
const objectsLoader: RouteHandler = (args) =>
  (objectsRoute.loader as unknown as RouteHandler)(args);
const objectsAction: RouteHandler = (args) =>
  (objectsRoute.action as unknown as RouteHandler)(args);
const objectAction: RouteHandler = (args) =>
  (objectRoute.action as unknown as RouteHandler)(args);

async function seedUser(id: string): Promise<void> {
  await db.insert(authSchema.user).values({
    id,
    name: id,
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedBusinessSubscription(
  userId: string,
  planId = "business-monthly",
): Promise<void> {
  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId,
    status: "active",
    amountMinor: 699_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(NOW.getTime() - 24 * 60 * 60_000),
    currentPeriodEnd: new Date(NOW.getTime() + 24 * 60 * 60_000),
    cancelAtPeriodEnd: false,
    isTest: false,
    canceledAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

async function seedEstimate(
  userId = USER_A,
  title = "Кухня",
  createdAt = new Date(),
): Promise<string> {
  const id = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId,
    title,
    status: "draft",
    createdAt,
    updatedAt: createdAt,
  });

  return id;
}

async function businessKey(
  userId = USER_A,
  scopes = [
    "estimates:read",
    "estimates:write",
    "clients:read",
    "clients:write",
    "objects:read",
    "objects:write",
  ],
) {
  const created = await apiKeys.createApiKey(userId, {
    name: "test",
    scopes,
  });

  if (!created.ok) throw new Error(created.error);

  return created.key;
}

function apiRequest(url: string, key: string, init: RequestInit = {}): Request {
  return new Request("https://app.example.com" + url, {
    ...init,
    headers: {
      authorization: "Bearer " + key,
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

function jsonRequest(
  url: string,
  key: string,
  body: unknown,
  method = "POST",
): Request {
  return apiRequest(url, key, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function responseJson(
  response: Response,
): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  integrationsSchema = await import("../../app/lib/db/integrations-schema");
  apiKeys = await import("../../app/lib/integrations/api-keys.server");
  apiHttp = await import("../../app/lib/integrations/api-http.server");
  webhooks = await import("../../app/lib/integrations/webhooks.server");
  estimatesRoute = await import("../../app/routes/api.v1.estimates");
  estimateRoute = await import("../../app/routes/api.v1.estimates.$id");
  clientsRoute = await import("../../app/routes/api.v1.clients");
  clientRoute = await import("../../app/routes/api.v1.clients.$id");
  objectsRoute = await import("../../app/routes/api.v1.objects");
  objectRoute = await import("../../app/routes/api.v1.objects.$id");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  const { resetRateLimits } =
    await import("../../app/lib/auth/rate-limit.server");

  resetRateLimits();
  await db.delete(integrationsSchema.webhookDelivery);
  await db.delete(integrationsSchema.webhookEndpoint);
  await db.delete(integrationsSchema.apiKey);
  await db.delete(integrationsSchema.webhookCursor);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
  // product_event cascade from user, but the estimate triggers leave rows with
  // a null estimate id while the user still exists; delete explicitly.
  await db.delete(
    (await import("../../app/lib/db/analytics-schema")).productEvent,
  );

  await seedUser(USER_A);
  await seedUser(USER_B);
});

describe("api keys and the plan gate", () => {
  it("refuses a key on a plan without the api capability", async () => {
    const created = await apiKeys.createApiKey(USER_A, {
      name: "free",
      scopes: ["estimates:read"],
    });

    expect(created.ok).toBe(false);
  });

  it("creates, lists and revokes a key without ever storing the plaintext", async () => {
    await seedBusinessSubscription(USER_A);

    const created = await apiKeys.createApiKey(USER_A, {
      name: "amoCRM",
      scopes: ["estimates:read", "estimates:read", "clients:read"],
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.key.key.startsWith("smeta_sk_")).toBe(true);
    expect(created.key.scopes).toEqual(["estimates:read", "clients:read"]);

    const rows = await db.select().from(integrationsSchema.apiKey);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.keyHash).not.toBe(created.key.key);
    expect(rows[0]?.keyHash).toMatch(/^[0-9a-f]{64}$/);

    const listed = await apiKeys.listApiKeys(USER_A);
    expect(listed[0]).toMatchObject({
      name: "amoCRM",
      keyPrefix: created.key.keyPrefix,
      scopes: ["estimates:read", "clients:read"],
      revokedAt: null,
    });
    expect("key" in (listed[0] ?? {})).toBe(false);

    const lookup = await apiKeys.lookupApiKey(created.key.key);
    expect(lookup.ok).toBe(true);

    expect(await apiKeys.revokeApiKey(USER_A, created.key.id)).toBe(true);
    expect(await apiKeys.revokeApiKey(USER_B, created.key.id)).toBe(false);
    expect((await apiKeys.lookupApiKey(created.key.key)).ok).toBe(false);
  });

  it("stops a valid key when the owner loses the capability", async () => {
    await seedBusinessSubscription(USER_A);
    const key = await businessKey(USER_A);

    expect((await apiKeys.lookupApiKey(key.key)).ok).toBe(true);

    await db
      .update(billingSchema.subscription)
      .set({ planId: "team-monthly" })
      .where(eq(billingSchema.subscription.userId, USER_A))
      .run();

    const response = await apiHttp.authenticateApi(
      apiRequest("/api/v1/me", key.key),
    );

    expect(response.ok).toBe(false);
    if (response.ok) return;

    expect(response.response.status).toBe(403);
    expect(await responseJson(response.response)).toMatchObject({
      error: { code: "plan_required" },
    });
  });

  it("rate limits one key and reports Retry-After", async () => {
    await seedBusinessSubscription(USER_A);
    const key = await businessKey(USER_A);
    let last: Awaited<ReturnType<ApiHttp["authenticateApi"]>> | null = null;

    for (let index = 0; index < apiHttp.API_RATE_LIMIT.limit + 1; index += 1) {
      last = await apiHttp.authenticateApi(
        apiRequest("/api/v1/me", key.key),
        new Date(NOW.getTime() + index),
      );
    }

    expect(last?.ok).toBe(false);
    if (!last || last.ok) return;

    expect(last.response.status).toBe(429);
    expect(last.response.headers.get("retry-after")).toBeTruthy();
  });
});

describe("public estimate api routes", () => {
  it("creates an estimate with sections and reads it back with a cursor", async () => {
    await seedBusinessSubscription(USER_A);
    const key = await businessKey(USER_A);

    const created = await estimatesAction({
      request: jsonRequest("/api/v1/estimates", key.key, {
        title: "Ремонт кухни",
        clientName: "Мария",
        clientPhone: "+7 900 000-00-00",
        sections: [
          {
            title: "Работы",
            items: [
              {
                name: "Плитка",
                unit: "м²",
                quantityMilli: 12_500,
                unitPriceMinor: 100_000,
              },
            ],
          },
        ],
      }),
    });

    expect(created.status).toBe(201);
    const createdBody = await responseJson(created);

    expect(createdBody).toMatchObject({
      title: "Ремонт кухни",
      clientName: "Мария",
      totalMinor: 1_250_000,
      status: "draft",
    });
    expect(createdBody.sections).toHaveLength(1);

    const listed = await estimatesLoader({
      request: apiRequest("/api/v1/estimates?limit=1", key.key),
    });
    const page = await responseJson(listed);

    expect(page.data).toHaveLength(1);
    expect(page.nextCursor).toBeNull();

    const detail = await estimateLoader({
      request: apiRequest("/api/v1/estimates/" + createdBody.id, key.key),
      params: { id: createdBody.id },
    });

    expect(detail.status).toBe(200);
    const detailBody = await responseJson(detail);
    expect(detailBody).toMatchObject({
      id: createdBody.id,
      totalMinor: 1_250_000,
    });
    expect(detailBody.costMinor).toBeUndefined();
    expect(detailBody.marginMinor).toBeUndefined();
  });

  it("returns 403 when the key lacks the write scope", async () => {
    await seedBusinessSubscription(USER_A);
    const key = await businessKey(USER_A, ["estimates:read"]);

    const response = await estimatesAction({
      request: jsonRequest("/api/v1/estimates", key.key, { title: "x" }),
    });

    expect(response.status).toBe(403);
    expect(await responseJson(response)).toMatchObject({
      error: { code: "forbidden" },
    });
  });

  it("hides another owner's estimate behind the same 404", async () => {
    await seedBusinessSubscription(USER_A);
    await seedBusinessSubscription(USER_B);
    const keyB = await businessKey(USER_B);
    const estimateId = await seedEstimate(USER_A);

    const response = await estimateLoader({
      request: apiRequest("/api/v1/estimates/" + estimateId, keyB.key),
      params: { id: estimateId },
    });

    expect(response.status).toBe(404);
  });

  it("serves the same rows as CSV", async () => {
    await seedBusinessSubscription(USER_A);
    const key = await businessKey(USER_A);
    await seedEstimate(USER_A, "Кухня, смета");

    const response = await estimatesLoader({
      request: apiRequest("/api/v1/estimates?format=csv", key.key),
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const csv = new TextDecoder().decode(bytes);

    expect(response.headers.get("content-type")).toContain("text/csv");
    // Response.text() strips the BOM, so the bytes are checked directly.
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv).toContain('"Кухня, смета"');
  });

  it("creates and edits a client and an object through the routes", async () => {
    await seedBusinessSubscription(USER_A);
    const key = await businessKey(USER_A);

    const createdClient = await clientsAction({
      request: jsonRequest("/api/v1/clients", key.key, {
        name: "Мария",
        phone: "+7 900 000-00-00",
        note: "Позвонить",
      }),
    });
    const clientBody = await responseJson(createdClient);

    expect(createdClient.status).toBe(201);
    expect(clientBody).toMatchObject({ name: "Мария", note: "Позвонить" });

    const clientId = String(clientBody.id);
    const patched = await clientAction({
      request: jsonRequest(
        "/api/v1/clients/" + clientId,
        key.key,
        { note: "" },
        "PATCH",
      ),
      params: { id: clientId },
    });
    const patchedBody = await responseJson(patched);

    expect(patchedBody).toMatchObject({ id: clientId, note: "" });

    const listedClients = await clientsLoader({
      request: apiRequest("/api/v1/clients", key.key),
    });
    expect(((await responseJson(listedClients)).data as unknown[]).length).toBe(
      1,
    );

    const createdObject = await objectsAction({
      request: jsonRequest("/api/v1/objects", key.key, {
        name: "Кухня",
        address: "ул. Ленина, 1",
        clientId,
      }),
    });
    const objectBody = await responseJson(createdObject);

    expect(createdObject.status).toBe(201);
    expect(objectBody).toMatchObject({
      name: "Кухня",
      clientId,
      clientName: "Мария",
    });

    const objectId = String(objectBody.id);
    const patchedObject = await objectAction({
      request: jsonRequest(
        "/api/v1/objects/" + objectId,
        key.key,
        { note: "" },
        "PATCH",
      ),
      params: { id: objectId },
    });

    expect(await responseJson(patchedObject)).toMatchObject({
      id: objectId,
      note: "",
    });
    expect(
      (
        (
          await responseJson(
            await objectsLoader({
              request: apiRequest("/api/v1/objects", key.key),
            }),
          )
        ).data as unknown[]
      ).length,
    ).toBe(1);
  });
});

describe("webhook outbox", () => {
  it("fans out a product event, signs it and records the delivery once", async () => {
    await seedBusinessSubscription(USER_A);
    const endpoint = await webhooks.createWebhookEndpoint(USER_A, {
      name: "CRM",
      url: "https://example.com/hooks/smeta",
      events: [],
    });

    expect(endpoint.ok).toBe(true);
    if (!endpoint.ok) return;

    await seedEstimate(USER_A, "Согласование");
    const sent: WebhookTransportRequest[] = [];
    const transport: WebhookTransport = async (request) => {
      sent.push(request);

      return { status: 200, bodyExcerpt: "ok", error: null };
    };

    const tickNow = new Date(Date.now() + 2_000);
    const tick = await webhooks.runWebhookTick({ now: tickNow, transport });

    expect(tick.fannedOut).toBe(1);
    expect(tick.sent).toBe(1);
    expect(sent).toHaveLength(1);

    const request = sent[0]!;
    expect(request.url).toBe("https://example.com/hooks/smeta");
    expect(request.headers["x-smeta-event"]).toBe("estimate.created");
    expect(request.headers["idempotency-key"]).toBeTruthy();

    const signatureHeader = request.headers["x-smeta-signature"] ?? "";
    const match = /^t=(\d+),v1=([0-9a-f]+)$/.exec(signatureHeader);
    expect(match).not.toBeNull();
    if (!match) return;

    expect(
      (
        await import("../../app/lib/integrations/secrets.server")
      ).verifyWebhookSignature(
        endpoint.endpoint.secret,
        Number(match[1]),
        request.body,
        match[2]!,
      ),
    ).toBe(true);

    const deliveryRows = await db
      .select()
      .from(integrationsSchema.webhookDelivery);
    expect(deliveryRows).toHaveLength(1);
    expect(deliveryRows[0]).toMatchObject({
      state: "sent",
      attempts: 1,
      responseStatus: 200,
    });

    const again = await webhooks.runWebhookTick({
      now: new Date(tickNow.getTime() + 1_000),
      transport,
    });

    expect(again.sent).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it("retries a 500 on the ladder and keeps the delivery id stable", async () => {
    await seedBusinessSubscription(USER_A);
    const endpoint = await webhooks.createWebhookEndpoint(USER_A, {
      name: "CRM",
      url: "https://example.com/hooks/smeta",
      events: ["estimate.created"],
    });

    if (!endpoint.ok) throw new Error(endpoint.error);

    await seedEstimate(USER_A);
    const ids: string[] = [];
    let status = 500;
    const transport: WebhookTransport = async (request) => {
      ids.push(request.headers["idempotency-key"] ?? "");

      return { status, bodyExcerpt: "no", error: null };
    };

    const firstNow = new Date(Date.now() + 2_000);
    const first = await webhooks.runWebhookTick({ now: firstNow, transport });

    expect(first.failed).toBe(1);

    const [failed] = await db.select().from(integrationsSchema.webhookDelivery);

    expect(failed).toMatchObject({ state: "failed", attempts: 1 });
    expect(failed?.responseStatus).toBe(500);
    expect(failed?.nextAttemptAt?.getTime()).toBe(firstNow.getTime() + 60_000);

    status = 200;
    const second = await webhooks.runWebhookTick({
      now: new Date(firstNow.getTime() + 61_000),
      transport,
    });

    expect(second.sent).toBe(1);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);

    const [sent] = await db.select().from(integrationsSchema.webhookDelivery);
    expect(sent).toMatchObject({ state: "sent", attempts: 2 });
  });

  it("only queues events the endpoint subscribed to", async () => {
    await seedBusinessSubscription(USER_A);
    const endpoint = await webhooks.createWebhookEndpoint(USER_A, {
      name: "approvals only",
      url: "https://example.com/hooks/smeta",
      events: ["estimate.approved"],
    });

    if (!endpoint.ok) throw new Error(endpoint.error);

    const estimateId = await seedEstimate(USER_A);

    await db
      .update(estimatesSchema.estimate)
      .set({ status: "approved", approvedAt: new Date(Date.now() + 1_500) })
      .where(eq(estimatesSchema.estimate.id, estimateId))
      .run();

    const transport = okTransport;

    await webhooks.runWebhookTick({
      now: new Date(Date.now() + 3_000),
      transport,
    });

    const rows = await db.select().from(integrationsSchema.webhookDelivery);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.eventName).toBe("estimate.approved");
  });

  it("skips queued deliveries for a disabled endpoint", async () => {
    await seedBusinessSubscription(USER_A);
    const endpoint = await webhooks.createWebhookEndpoint(USER_A, {
      name: "CRM",
      url: "https://example.com/hooks/smeta",
      events: [],
    });

    if (!endpoint.ok) throw new Error(endpoint.error);

    await seedEstimate(USER_A);

    // Queue first, then disable: a delivery that was already queued must not
    // be posted after the owner turned the endpoint off.
    const queued = await webhooks.dispatchProductEvents(
      new Date(Date.now() + 2_000),
    );
    expect(queued.deliveries).toBe(1);

    await webhooks.setWebhookEndpointActive(
      USER_A,
      endpoint.endpoint.id,
      false,
    );

    const transport = forbiddenTransport;

    const tick = await webhooks.sendDueWebhookDeliveries(
      new Date(Date.now() + 3_000),
      transport,
    );

    expect(tick.skipped).toBe(1);
    const [row] = await db.select().from(integrationsSchema.webhookDelivery);
    expect(row).toMatchObject({
      state: "skipped",
      lastError: "endpoint_disabled",
    });
  });

  it("stops fan-out and queued sends when the owner downgrades", async () => {
    await seedBusinessSubscription(USER_A);
    const endpoint = await webhooks.createWebhookEndpoint(USER_A, {
      name: "CRM",
      url: "https://example.com/hooks/smeta",
      events: [],
    });

    if (!endpoint.ok) throw new Error(endpoint.error);

    const setPlan = async (planId: string) => {
      await db
        .update(billingSchema.subscription)
        .set({ planId })
        .where(eq(billingSchema.subscription.userId, USER_A))
        .run();
    };

    await setPlan("team-monthly");
    await seedEstimate(USER_A);

    const fanout = await webhooks.dispatchProductEvents(
      new Date(Date.now() + 2_000),
    );

    // The endpoint is configured but the plan no longer includes api, so no
    // new delivery is queued.
    expect(fanout.deliveries).toBe(0);

    // A delivery queued while the plan was active is skipped after a
    // downgrade, never posted.
    await setPlan("business-monthly");
    await seedEstimate(USER_A);
    const queued = await webhooks.dispatchProductEvents(
      new Date(Date.now() + 3_000),
    );
    expect(queued.deliveries).toBe(1);

    await setPlan("team-monthly");
    const sent = await webhooks.sendDueWebhookDeliveries(
      new Date(Date.now() + 4_000),
      forbiddenTransport,
    );

    expect(sent.skipped).toBe(1);
    const [row] = await db.select().from(integrationsSchema.webhookDelivery);
    expect(row).toMatchObject({
      state: "skipped",
      lastError: "plan_required",
    });
  });

  it("refuses to create an endpoint on a plan without api", async () => {
    const result = await webhooks.createWebhookEndpoint(USER_A, {
      name: "CRM",
      url: "https://example.com/hooks/smeta",
      events: [],
    });

    expect(result.ok).toBe(false);
  });
});
