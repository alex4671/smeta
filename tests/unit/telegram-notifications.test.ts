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

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let notificationsSchema: typeof import("../../app/lib/db/notifications-schema");
let telegramSchema: typeof import("../../app/lib/db/telegram-schema");
let outbox: typeof import("../../app/lib/notifications/outbox.server");
let preferences: typeof import("../../app/lib/notifications/preferences.server");
let link: typeof import("../../app/lib/telegram/link.server");
let apiModule: typeof import("../../app/lib/telegram/api.server");

const USER = "user-1";

type FakeApi = ReturnType<typeof createFakeApi>;

function createFakeApi() {
  return {
    sendMessage: vi.fn<
      (input: { chatId: string; text: string }) => Promise<void>
    >(async () => {}),
    sendDocument: vi.fn<(input: unknown) => Promise<void>>(async () => {}),
    answerCallbackQuery: vi.fn<(input: unknown) => Promise<void>>(
      async () => {},
    ),
  };
}

async function seedUser() {
  await db.insert(schema.user).values({
    id: USER,
    name: "Ada",
    email: "ada@example.com",
    emailVerified: false,
  });
}

async function linkChat(chatId = "123456789") {
  const issued = await link.issueTelegramLinkCode(USER);
  const bound = await link.bindTelegramChat({
    code: issued.code,
    chatId,
    chatType: "private",
    username: "ada",
  });

  if (!bound.ok) throw new Error("link failed");
}

async function telegramOnlyPreferences() {
  await preferences.saveNotificationPreferences(USER, {
    emailEnabled: false,
    telegramEnabled: true,
    pushEnabled: false,
    digestEnabled: false,
  });
}

function viewed(objectId = "estimate-1") {
  return outbox.emitNotification({
    userId: USER,
    eventType: "estimate.viewed",
    objectId,
    payload: {
      estimateTitle: "Ремонт кухни",
      estimateUrl: "https://app.example.com/estimates/estimate-1",
      occurredAt: "2026-12-03T10:00:00.000Z",
    },
  });
}

async function delivery(channel: "email" | "telegram" | "push" = "telegram") {
  const rows = await db
    .select()
    .from(notificationsSchema.notificationDelivery)
    .where(eq(notificationsSchema.notificationDelivery.channel, channel));

  return rows[0];
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  telegramSchema = await import("../../app/lib/db/telegram-schema");
  outbox = await import("../../app/lib/notifications/outbox.server");
  preferences = await import("../../app/lib/notifications/preferences.server");
  link = await import("../../app/lib/telegram/link.server");
  apiModule = await import("../../app/lib/telegram/api.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  vi.stubEnv("TELEGRAM_LINK_SECRET", "telegram-test-secret");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com");
  delete process.env.TELEGRAM_LINK_CODE_TTL_MS;
  delete process.env.NOTIFICATION_RATE_LIMIT_PER_HOUR;
  delete process.env.NOTIFICATION_MAX_ATTEMPTS;
  delete process.env.NOTIFICATION_BATCH_SIZE;

  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(notificationsSchema.notificationPreference);
  await db.delete(telegramSchema.telegramLinkCode);
  await db.delete(telegramSchema.telegramLink);
  await db.delete(schema.user);

  await seedUser();
  await telegramOnlyPreferences();
});

afterEach(() => {
  apiModule.setTelegramApi(null);
  vi.unstubAllEnvs();
});

describe("telegram channel delivery", () => {
  it("sends one message per event and never sends the same event twice", async () => {
    const fake: FakeApi = createFakeApi();

    apiModule.setTelegramApi(fake);
    await linkChat();

    const first = await viewed();
    const duplicate = await viewed();

    expect(first.created).toBe(true);
    expect(duplicate.created).toBe(false);

    const now = new Date();
    const result = await outbox.runNotificationTick(now);

    expect(result.sent).toBe(1);
    expect(fake.sendMessage).toHaveBeenCalledTimes(1);
    expect(fake.sendMessage.mock.calls[0]?.[0]).toMatchObject({
      chatId: "123456789",
    });
    expect(fake.sendMessage.mock.calls[0]?.[0].text).toContain("Ремонт кухни");

    await outbox.runNotificationTick(new Date(now.getTime() + 60_000));
    expect(fake.sendMessage).toHaveBeenCalledTimes(1);

    await expect(delivery()).resolves.toMatchObject({
      state: "sent",
      attempts: 1,
    });
  });

  it("skips a user with no linked chat without spending retries", async () => {
    const fake: FakeApi = createFakeApi();

    apiModule.setTelegramApi(fake);
    await viewed();

    const result = await outbox.runNotificationTick(new Date());

    expect(result.skipped).toBe(1);
    expect(fake.sendMessage).not.toHaveBeenCalled();
    await expect(delivery()).resolves.toMatchObject({
      state: "skipped",
      lastError: "not_linked",
      attempts: 1,
      nextAttemptAt: null,
    });
  });

  it("retries a failed send with the shared backoff", async () => {
    const fake: FakeApi = createFakeApi();

    fake.sendMessage.mockRejectedValueOnce(new Error("telegram down"));
    apiModule.setTelegramApi(fake);
    await linkChat();
    await viewed();

    const firstNow = new Date();
    const first = await outbox.runNotificationTick(firstNow);

    expect(first.failed).toBe(1);
    await expect(delivery()).resolves.toMatchObject({
      state: "failed",
      attempts: 1,
      lastError: "Error",
    });
    const failed = await delivery();

    expect(failed?.nextAttemptAt).toEqual(
      new Date(firstNow.getTime() + 60_000),
    );

    await outbox.runNotificationTick(new Date(firstNow.getTime() + 30_000));
    expect(fake.sendMessage).toHaveBeenCalledTimes(1);

    const second = await outbox.runNotificationTick(
      new Date(firstNow.getTime() + 61_000),
    );

    expect(second.sent).toBe(1);
    expect(fake.sendMessage).toHaveBeenCalledTimes(2);
    await expect(delivery()).resolves.toMatchObject({
      state: "sent",
      attempts: 2,
      lastError: null,
    });
  });

  it("does not call the real API when no bot token is configured", async () => {
    const fake: FakeApi = createFakeApi();

    apiModule.setTelegramApi(fake);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    await linkChat();
    await viewed();

    const result = await outbox.runNotificationTick(new Date());

    expect(result.scanned).toBe(0);
    expect(fake.sendMessage).not.toHaveBeenCalled();
    await expect(delivery()).resolves.toMatchObject({
      state: "skipped",
      lastError: "unconfigured",
    });
  });
});
