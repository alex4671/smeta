process.env.DATABASE_URL = ":memory:";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  action as shareAction,
  loader as shareLoader,
} from "../../app/routes/s.$token";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");
type PaymentsSchema = typeof import("../../app/lib/db/payments-schema");
type ActsSchema = typeof import("../../app/lib/db/acts-schema");
type PortalSchema = typeof import("../../app/lib/db/portal-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Acts = typeof import("../../app/lib/acts/acts.server");
type Payments = typeof import("../../app/lib/payments/payments.server");
type Portal = typeof import("../../app/lib/portal/messages.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let notificationsSchema: NotificationsSchema;
let paymentsSchema: PaymentsSchema;
let actsSchema: ActsSchema;
let portalSchema: PortalSchema;
let estimates: Estimates;
let statusServer: StatusServer;
let share: Share;
let acts: Acts;
let payments: Payments;
let portal: Portal;

const IP = "203.0.113.77";
const REQUEST_ID = "01234567-89ab-cdef-0123-456789abcdef";

type RouteHandler = (args: unknown) => Promise<unknown>;

type PortalPage = {
  estimate: {
    title: string;
    totalLabel: string;
    sections: Array<{
      title: string;
      items: Array<{ name: string; totalLabel: string }>;
    }>;
  };
  photoGroups: Array<{
    kind: string;
    photos: Array<{ id: string; url: string }>;
  }>;
  acts: {
    percentLabel: string;
    closedLabel: string;
    items: Array<{ number: string; amountLabel: string }>;
  } | null;
  paymentMilestones: Array<{
    amountLabel: string;
    paidLabel: string;
    remainingLabel: string;
  }>;
  payment: {
    totalLabel: string;
    receivedLabel: string;
    debtLabel: string;
  };
  messages: Array<{
    id: string;
    author: "customer" | "owner";
    authorLabel: string;
    body: string;
    timeLabel: string;
  }>;
  canMessage: boolean;
};

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.append(name, value);
  }

  return data;
}

function requestFor(
  token: string,
  method: "GET" | "POST",
  fields: Record<string, string> = {},
  options: { origin?: string | null; ip?: string } = {},
): Request {
  const headers = new Headers({
    "x-forwarded-for": options.ip ?? IP,
    "user-agent": "Mozilla/5.0 Portal Test",
  });
  const origin =
    options.origin === undefined ? "http://localhost" : options.origin;

  if (origin !== null) headers.set("origin", origin);

  const init: RequestInit = { method, headers };

  if (method === "POST") init.body = form(fields);

  return new Request("http://localhost/s/" + token, init);
}

async function run(
  handler: unknown,
  request: Request,
  token: string,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    return {
      result: await (handler as RouteHandler)({
        request,
        params: { token },
        context: {},
      }),
    };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

function statusOf(result: unknown): number {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function messageFields(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    intent: "message",
    name: "Иван Петров",
    body: "Можно начать в понедельник?",
    consent: "yes",
    requestId: REQUEST_ID,
    ...overrides,
  };
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: id,
    email: id + "@example.com",
    emailVerified: false,
  });
}

type Seeded = {
  estimateId: string;
  token: string;
  visibleItemId: string;
  hiddenItemId: string;
  visiblePhotoId: string;
  hiddenPhotoId: string;
};

async function sharedPortal(
  options: { purpose?: "all" | "view" | "approval" | "payment" } = {},
): Promise<Seeded> {
  const estimateId = await estimates.createEstimate("user-a");
  const sectionId = await estimates.addSection("user-a", estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  const visibleItemId = await estimates.addItem(
    "user-a",
    estimateId,
    sectionId,
    {
      name: "Поклейка обоев",
      unit: "м²",
      quantityMilli: 10_000,
      unitPriceMinor: 100_000,
    },
  );
  const hiddenItemId = "hidden-item-" + estimateId;

  if (!visibleItemId) throw new Error("item not created");

  // A line the client must never see: hidden and carrying an internal cost.
  await db.insert(estimatesSchema.estimateItem).values({
    id: hiddenItemId,
    sectionId,
    name: "Скрытая строка себестоимости",
    unit: "шт.",
    quantityMilli: 1000,
    unitPriceMinor: 987_654_321,
    kind: "material",
    costPriceMinor: 987_654_321,
    clientVisible: false,
    position: 1,
  });

  const visiblePhotoId = "visible-photo-" + estimateId;
  const hiddenPhotoId = "hidden-photo-" + estimateId;

  await db.insert(estimatesSchema.estimateAttachment).values([
    {
      id: visiblePhotoId,
      userId: "user-a",
      estimateId,
      kind: "after",
      storageKey: "visible-" + estimateId + ".jpg",
      mimeType: "image/jpeg",
      sizeBytes: 10,
      clientVisible: true,
    },
    {
      id: hiddenPhotoId,
      userId: "user-a",
      estimateId,
      kind: "hidden_work",
      storageKey: "hidden-" + estimateId + ".jpg",
      mimeType: "image/jpeg",
      sizeBytes: 10,
      clientVisible: false,
    },
  ]);

  await payments.addMilestone("user-a", estimateId, {
    kind: "advance",
    amountMinor: 500_000,
    dueDate: new Date("2030-01-01T00:00:00.000Z"),
    status: "planned",
  });
  await payments.addPayment("user-a", estimateId, {
    amountMinor: 300_000,
    paidAt: new Date("2026-12-01T00:00:00.000Z"),
    method: "transfer",
    comment: "Перевод",
    allowOverpayment: false,
  });

  const issued = await share.issueShareLink("user-a", estimateId, {
    purpose: options.purpose ?? "all",
  });

  if (!issued) throw new Error("link not issued");

  await statusServer.moveEstimateStatus("user-a", estimateId, "send");

  return {
    estimateId,
    token: issued.token,
    visibleItemId,
    hiddenItemId,
    visiblePhotoId,
    hiddenPhotoId,
  };
}

async function loadPortal(token: string): Promise<PortalPage> {
  const page = await run(shareLoader, requestFor(token, "GET"), token);

  expect(page.thrown).toBeUndefined();

  return page.result as PortalPage;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  paymentsSchema = await import("../../app/lib/db/payments-schema");
  actsSchema = await import("../../app/lib/db/acts-schema");
  portalSchema = await import("../../app/lib/db/portal-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");
  share = await import("../../app/lib/estimates/share-token.server");
  acts = await import("../../app/lib/acts/acts.server");
  payments = await import("../../app/lib/payments/payments.server");
  portal = await import("../../app/lib/portal/messages.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  resetRateLimits();
  await db.delete(portalSchema.portalMessage);
  await db.delete(actsSchema.estimateAct);
  await db.delete(paymentsSchema.estimatePaymentRefund);
  await db.delete(paymentsSchema.estimatePayment);
  await db.delete(paymentsSchema.estimatePaymentMilestone);
  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(estimatesSchema.estimateAttachment);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("client portal data", () => {
  it("serves the estimate, visible photos and the money summary without internals", async () => {
    const seeded = await sharedPortal();

    await acts.issueAct("user-a", seeded.estimateId, {
      periodStart: new Date("2026-12-01T00:00:00.000Z"),
      periodEnd: new Date("2026-12-31T00:00:00.000Z"),
      confirmDuplicate: false,
      lines: [{ lineId: seeded.visibleItemId, quantityMilli: 5000 }],
    });

    const page = await loadPortal(seeded.token);
    const serialized = JSON.stringify(page);

    expect(page.estimate.title).toBeTruthy();
    expect(page.estimate.totalLabel).toBe("10 000 ₽");
    expect(page.estimate.sections[0]?.items.map((item) => item.name)).toEqual([
      "Поклейка обоев",
    ]);

    // Acts drive progress, photos arrive only with the client flag, and the
    // schedule drives the received/debt numbers.
    expect(page.acts).toMatchObject({
      percentLabel: "50%",
      closedLabel: "5 000 ₽",
    });
    expect(page.acts?.items[0]?.amountLabel).toBe("5 000 ₽");
    expect(page.photoGroups).toHaveLength(1);
    expect(page.photoGroups[0]?.photos.map((photo) => photo.id)).toEqual([
      seeded.visiblePhotoId,
    ]);
    expect(page.paymentMilestones[0]).toMatchObject({
      amountLabel: "5 000 ₽",
      paidLabel: "3 000 ₽",
      remainingLabel: "2 000 ₽",
    });
    expect(page.payment).toMatchObject({
      receivedLabel: "3 000 ₽",
      debtLabel: "7 000 ₽",
    });

    // Nothing internal reaches the customer: no hidden line, no purchase cost,
    // no hidden photo id and no owner identifier.
    expect(serialized).not.toContain("Скрытая строка себестоимости");
    expect(serialized).not.toContain("987654321");
    expect(serialized).not.toContain(seeded.hiddenPhotoId);
    expect(serialized).not.toContain("costPriceMinor");
    expect(serialized).not.toContain("user-a");
  });

  it("re-reads the living page as acts and payments change", async () => {
    const seeded = await sharedPortal();

    const before = await loadPortal(seeded.token);

    expect(before.payment.receivedLabel).toBe("3 000 ₽");
    expect(before.acts).toBeNull();

    await acts.issueAct("user-a", seeded.estimateId, {
      periodStart: new Date("2026-12-01T00:00:00.000Z"),
      periodEnd: new Date("2026-12-31T00:00:00.000Z"),
      confirmDuplicate: false,
      lines: [{ lineId: seeded.visibleItemId, quantityMilli: 10_000 }],
    });
    await payments.addPayment("user-a", seeded.estimateId, {
      amountMinor: 200_000,
      paidAt: new Date("2026-12-02T00:00:00.000Z"),
      method: "cash",
      comment: "",
      allowOverpayment: false,
    });

    const after = await loadPortal(seeded.token);

    expect(after.acts).toMatchObject({ percentLabel: "100%" });
    expect(after.payment.receivedLabel).toBe("5 000 ₽");
    expect(after.payment.debtLabel).toBe("5 000 ₽");
  });
});

describe("portal messages", () => {
  it("stores one message per request id and notifies the owner once", async () => {
    const seeded = await sharedPortal();

    const first = await run(
      shareAction,
      requestFor(seeded.token, "POST", messageFields()),
      seeded.token,
    );

    expect(first.thrown).toBeUndefined();
    expect(statusOf(first.result)).toBe(200);
    expect(dataOf(first.result)).toMatchObject({
      ok: "Сообщение отправлено исполнителю.",
    });

    const rows = await portal.listPortalMessages("user-a", seeded.estimateId);

    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toMatchObject({
      author: "customer",
      authorName: "Иван Петров",
      body: "Можно начать в понедельник?",
    });

    const events = await db
      .select()
      .from(notificationsSchema.notificationEvent)
      .where(
        eq(notificationsSchema.notificationEvent.eventType, "estimate.message"),
      );

    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]!.payload)).toMatchObject({
      comment: "Можно начать в понедельник?",
      clientName: "Иван Петров",
    });

    const repeat = await run(
      shareAction,
      requestFor(seeded.token, "POST", messageFields()),
      seeded.token,
    );

    expect(dataOf(repeat.result)).toMatchObject({
      ok: "Сообщение уже отправлено.",
    });
    expect(
      await portal.listPortalMessages("user-a", seeded.estimateId),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(notificationsSchema.notificationEvent)
        .where(
          eq(
            notificationsSchema.notificationEvent.eventType,
            "estimate.message",
          ),
        ),
    ).toHaveLength(1);
  });

  it("shows the customer thread and the owner reply on the public page", async () => {
    const seeded = await sharedPortal();

    await run(
      shareAction,
      requestFor(seeded.token, "POST", messageFields()),
      seeded.token,
    );

    const reply = await portal.replyToPortalMessage(
      "user-a",
      seeded.estimateId,
      {
        body: "Да, начнём в понедельник в 9:00.",
        requestId: "abcdef01-2345-6789-abcd-ef0123456789",
      },
    );

    expect(reply.ok).toBe(true);

    const page = await loadPortal(seeded.token);

    expect(page.messages.map((message) => message.author)).toEqual([
      "customer",
      "owner",
    ]);
    expect(page.messages[0]?.body).toBe("Можно начать в понедельник?");
    expect(page.messages[1]?.body).toBe("Да, начнём в понедельник в 9:00.");
    expect(page.messages[0]?.timeLabel).toMatch(
      /^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2} UTC$/,
    );

    // The owner sees the same thread, and another account sees nothing.
    expect(
      (await portal.listPortalMessages("user-a", seeded.estimateId))?.map(
        (message) => message.author,
      ),
    ).toEqual(["customer", "owner"]);
    expect(
      await portal.listPortalMessages("user-b", seeded.estimateId),
    ).toBeNull();
    expect(
      await portal.replyToPortalMessage("user-b", seeded.estimateId, {
        body: "Чужой ответ",
        requestId: "11111111-1111-1111-1111-111111111111",
      }),
    ).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("validates the message and protects the public write", async () => {
    const seeded = await sharedPortal();

    const empty = await run(
      shareAction,
      requestFor(seeded.token, "POST", messageFields({ body: "" })),
      seeded.token,
    );

    expect(statusOf(empty.result)).toBe(400);
    expect(dataOf(empty.result).error).toBe("Напишите сообщение.");

    const crossSite = await run(
      shareAction,
      requestFor(seeded.token, "POST", messageFields(), {
        origin: "https://evil.example",
      }),
      seeded.token,
    );

    expect((crossSite.result as Response).status).toBe(403);

    const viewOnly = await sharedPortal({ purpose: "view" });
    const blocked = await run(
      shareAction,
      requestFor(viewOnly.token, "POST", messageFields()),
      viewOnly.token,
    );

    expect(statusOf(blocked.result)).toBe(403);

    await share.revokeShareLink("user-a", seeded.estimateId);

    const revoked = await run(
      shareAction,
      requestFor(seeded.token, "POST", messageFields()),
      seeded.token,
    );

    expect(revoked.thrown?.status).toBe(404);
  });
});
