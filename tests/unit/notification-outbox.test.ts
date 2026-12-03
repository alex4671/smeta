process.env.DATABASE_URL = ":memory:";

import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mail = vi.hoisted(() => ({
  sendTemplateEmail: vi.fn<(options: unknown) => Promise<unknown>>(
    async () => ({}),
  ),
}));

vi.mock("../../app/lib/email/send-template.server", () => mail);

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let notificationsSchema: typeof import("../../app/lib/db/notifications-schema");
let emitNotification: (typeof import("../../app/lib/notifications/outbox.server"))["emitNotification"];
let runNotificationTick: (typeof import("../../app/lib/notifications/outbox.server"))["runNotificationTick"];
let saveNotificationPreferences: (typeof import("../../app/lib/notifications/preferences.server"))["saveNotificationPreferences"];

const userId = "user-1";
const DAY_MS = 24 * 60 * 60 * 1000;

type Sent = {
  template: string;
  to: string;
  props: Record<string, unknown>;
  idempotencyKey?: string;
};

function sent(template?: string): Sent[] {
  return mail.sendTemplateEmail.mock.calls
    .map(([options]) => options as Sent)
    .filter((options) => !template || options.template === template);
}

async function seedUser(id = userId, email = id + "@example.com") {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email,
    emailVerified: false,
  });
}

function viewed(objectId = "estimate-1") {
  return emitNotification({
    userId,
    eventType: "estimate.viewed",
    objectId,
    payload: {
      estimateTitle: "Ремонт кухни",
      estimateUrl: "https://app.example.com/estimates/estimate-1",
      occurredAt: "2026-12-02T09:00:00.000Z",
    },
  });
}

function approved(objectId = "approval-1") {
  return emitNotification({
    userId,
    eventType: "estimate.approved",
    objectId,
    payload: {
      estimateTitle: "Ремонт кухни",
      estimateUrl: "https://app.example.com/estimates/estimate-1",
      amountLabel: "120 000 ₽",
      clientName: "Мария",
      occurredAt: "2026-12-02T10:00:00.000Z",
    },
  });
}

async function deliveries() {
  return db.select().from(notificationsSchema.notificationDelivery);
}

async function events() {
  return db.select().from(notificationsSchema.notificationEvent);
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");

  const outbox = await import("../../app/lib/notifications/outbox.server");

  emitNotification = outbox.emitNotification;
  runNotificationTick = outbox.runNotificationTick;

  saveNotificationPreferences = (
    await import("../../app/lib/notifications/preferences.server")
  ).saveNotificationPreferences;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  mail.sendTemplateEmail.mockReset();
  mail.sendTemplateEmail.mockResolvedValue({});

  vi.stubEnv("NIGHTMAIL_API_KEY", "test-key");
  vi.stubEnv("NIGHTMAIL_FROM_EMAIL", "hello@example.com");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com");
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.WEB_PUSH_PUBLIC_KEY;
  delete process.env.WEB_PUSH_PRIVATE_KEY;
  delete process.env.NOTIFICATION_RATE_LIMIT_PER_HOUR;
  delete process.env.NOTIFICATION_MAX_ATTEMPTS;
  delete process.env.NOTIFICATION_BATCH_SIZE;
  delete process.env.NOTIFICATION_DIGEST_INTERVAL_MS;

  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(notificationsSchema.notificationPreference);
  await db.delete(schema.user);

  await seedUser();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("emitting an event", () => {
  it("writes one event and one delivery per channel, skipping unconfigured channels", async () => {
    await saveNotificationPreferences(userId, {
      emailEnabled: true,
      telegramEnabled: true,
      pushEnabled: true,
      digestEnabled: false,
    });

    const first = await viewed();

    expect(first.created).toBe(true);
    expect(first.deliveries).toBe(3);

    expect(await events()).toHaveLength(1);

    const rows = await deliveries();

    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.channel === "email")).toMatchObject({
      state: "pending",
      attempts: 0,
      lastError: null,
    });
    expect(rows.find((row) => row.channel === "telegram")).toMatchObject({
      state: "skipped",
      lastError: "unconfigured",
    });
    expect(rows.find((row) => row.channel === "push")).toMatchObject({
      state: "skipped",
      lastError: "unconfigured",
    });
  });

  it("does not write a second event or delivery for the same type and object", async () => {
    const first = await viewed("estimate-42");
    const second = await viewed("estimate-42");

    expect(first.created).toBe(true);
    expect(second).toMatchObject({ created: false, deliveries: 0 });
    expect(second.eventId).toBe(first.eventId);

    expect(await events()).toHaveLength(1);
    expect(await deliveries()).toHaveLength(3);
    expect(mail.sendTemplateEmail).not.toHaveBeenCalled();
  });

  it("skips a channel the user switched off", async () => {
    await saveNotificationPreferences(userId, {
      emailEnabled: false,
      telegramEnabled: true,
      pushEnabled: false,
      digestEnabled: false,
    });

    await viewed();

    const rows = await deliveries();

    expect(rows.find((row) => row.channel === "email")).toMatchObject({
      state: "skipped",
      lastError: "channel_disabled",
    });
    // Telegram is on but has no token, so it is a clean unconfigured skip.
    expect(rows.find((row) => row.channel === "telegram")).toMatchObject({
      state: "skipped",
      lastError: "unconfigured",
    });
  });

  it("rate limits a burst on one channel", async () => {
    vi.stubEnv("NOTIFICATION_RATE_LIMIT_PER_HOUR", "2");

    await viewed("estimate-1");
    await viewed("estimate-2");
    const third = await viewed("estimate-3");

    expect(third.created).toBe(true);

    const emails = (await deliveries()).filter(
      (row) => row.channel === "email",
    );

    expect(emails.map((row) => row.state)).toEqual([
      "pending",
      "pending",
      "skipped",
    ]);
    expect(emails[2]?.lastError).toBe("rate_limited");
  });
});

describe("sending the outbox", () => {
  it("sends one email for one event and never again on a second tick", async () => {
    await viewed();

    const firstNow = new Date();
    const first = await runNotificationTick(firstNow);

    expect(first.sent).toBe(1);
    expect(sent("estimate-viewed")).toHaveLength(1);

    const email = (await deliveries()).find((row) => row.channel === "email");

    expect(email).toMatchObject({ state: "sent", attempts: 1 });
    expect(email?.sentAt).toBeInstanceOf(Date);

    const second = await runNotificationTick(
      new Date(firstNow.getTime() + 5 * 60_000),
    );

    expect(second.sent).toBe(0);
    expect(sent("estimate-viewed")).toHaveLength(1);
  });

  it("retries a failed send with backoff and the same provider key", async () => {
    mail.sendTemplateEmail.mockRejectedValueOnce(new Error("mailbox down"));

    await viewed();

    const firstNow = new Date();
    const first = await runNotificationTick(firstNow);

    expect(first.failed).toBe(1);
    expect(sent("estimate-viewed")).toHaveLength(1);

    const failed = (await deliveries()).find((row) => row.channel === "email");

    expect(failed).toMatchObject({ state: "failed", attempts: 1 });
    expect(failed?.lastError).toBe("Error");
    expect(failed?.nextAttemptAt).toEqual(
      new Date(firstNow.getTime() + 60_000),
    );

    // Not due yet: the tick must not hammer the provider.
    await runNotificationTick(new Date(firstNow.getTime() + 30_000));
    expect(sent("estimate-viewed")).toHaveLength(1);

    await runNotificationTick(new Date(firstNow.getTime() + 61_000));

    const retried = sent("estimate-viewed");

    expect(retried).toHaveLength(2);
    expect(retried[1]?.idempotencyKey).toBe(retried[0]?.idempotencyKey);

    const after = (await deliveries()).find((row) => row.channel === "email");

    expect(after).toMatchObject({ state: "sent", attempts: 2 });
    expect(after?.lastError).toBeNull();
  });

  it("retries a delivery whose claim lease expired", async () => {
    await viewed();

    const email = (await deliveries()).find((row) => row.channel === "email");

    await db
      .update(notificationsSchema.notificationDelivery)
      .set({
        state: "claimed",
        attempts: 1,
        claimedAt: new Date("2026-12-02T11:00:00.000Z"),
        leaseUntil: new Date("2026-12-02T11:02:00.000Z"),
        claimToken: "dead-tick",
        nextAttemptAt: new Date("2026-12-02T11:00:00.000Z"),
      })
      .where(eq(notificationsSchema.notificationDelivery.id, email!.id));

    const result = await runNotificationTick(
      new Date("2026-12-02T12:00:00.000Z"),
    );

    expect(result.sent).toBe(1);
    expect(sent("estimate-viewed")).toHaveLength(1);

    const after = (await deliveries()).find((row) => row.channel === "email");

    expect(after).toMatchObject({ state: "sent", attempts: 2 });
    expect(after?.claimToken).toBeNull();
  });

  it("does not touch a claim whose lease is still live", async () => {
    await viewed();

    const email = (await deliveries()).find((row) => row.channel === "email");

    await db
      .update(notificationsSchema.notificationDelivery)
      .set({
        state: "claimed",
        attempts: 1,
        claimedAt: new Date("2026-12-02T12:00:00.000Z"),
        leaseUntil: new Date("2026-12-02T12:02:00.000Z"),
        claimToken: "live-tick",
      })
      .where(eq(notificationsSchema.notificationDelivery.id, email!.id));

    const result = await runNotificationTick(
      new Date("2026-12-02T12:01:00.000Z"),
    );

    expect(result.sent).toBe(0);
    expect(mail.sendTemplateEmail).not.toHaveBeenCalled();
  });

  it("skips Telegram without a linked chat and push while its transport is not built", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "telegram-token");
    vi.stubEnv("WEB_PUSH_PUBLIC_KEY", "public-key");
    vi.stubEnv("WEB_PUSH_PRIVATE_KEY", "private-key");
    await saveNotificationPreferences(userId, {
      emailEnabled: true,
      telegramEnabled: true,
      pushEnabled: true,
      digestEnabled: false,
    });

    await viewed();

    const pending = await deliveries();

    expect(pending.find((row) => row.channel === "telegram")?.state).toBe(
      "pending",
    );
    expect(pending.find((row) => row.channel === "push")?.state).toBe(
      "pending",
    );

    const result = await runNotificationTick(new Date());

    expect(result.skipped).toBe(2);

    const after = await deliveries();

    expect(after.find((row) => row.channel === "telegram")).toMatchObject({
      state: "skipped",
      lastError: "not_linked",
    });
    expect(after.find((row) => row.channel === "push")).toMatchObject({
      state: "skipped",
      lastError: "not_implemented",
    });
  });
});

describe("digest", () => {
  it("batches several events into one email per window", async () => {
    await saveNotificationPreferences(userId, {
      emailEnabled: true,
      telegramEnabled: false,
      pushEnabled: false,
      digestEnabled: true,
    });

    await viewed("estimate-1");
    await approved("approval-1");

    const now = new Date();
    const first = await runNotificationTick(now);

    expect(first.digests).toBe(1);
    expect(sent()).toHaveLength(1);
    expect(sent("notification-digest")[0]?.props).toMatchObject({
      items: [{ heading: "Смету открыли" }, { heading: "Смета согласована" }],
    });

    const emails = (await deliveries()).filter(
      (row) => row.channel === "email",
    );

    expect(emails.map((row) => row.state)).toEqual(["sent", "sent"]);
    expect(emails[0]?.digestId).toBe(emails[1]?.digestId);

    const second = await runNotificationTick(new Date(now.getTime() + 60_000));

    expect(second.digests).toBe(0);
    expect(sent()).toHaveLength(1);

    // A new event waits for the next window, then gets its own digest.
    await emitNotification({
      userId,
      eventType: "payment.received",
      objectId: "payment-1",
      payload: {
        amountLabel: "40 000 ₽",
        estimateTitle: "Ремонт кухни",
        occurredAt: "2026-12-02T13:00:00.000Z",
      },
    });

    const next = await runNotificationTick(new Date(now.getTime() + DAY_MS));

    expect(next.digests).toBe(1);
    expect(sent()).toHaveLength(2);
    expect(sent("notification-digest")[1]?.props).toMatchObject({
      items: [{ heading: "Платёж 40 000 ₽ получен" }],
    });
  });
});
