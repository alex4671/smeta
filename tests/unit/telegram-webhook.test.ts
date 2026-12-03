process.env.DATABASE_URL = ":memory:";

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
let telegramSchema: typeof import("../../app/lib/db/telegram-schema");
let notificationsSchema: typeof import("../../app/lib/db/notifications-schema");
let estimates: typeof import("../../app/lib/estimates/estimates.server");
let share: typeof import("../../app/lib/estimates/share-token.server");
let link: typeof import("../../app/lib/telegram/link.server");
let webhook: typeof import("../../app/lib/telegram/webhook.server");

const USER_A = "user-a";
const USER_B = "user-b";
const CHAT_A = "777000111";
const SECRET = "webhook-secret";
const IP = "203.0.113.10";

type FakeApi = ReturnType<typeof createFakeApi>;

function createFakeApi() {
  return {
    sendMessage: vi.fn<(input: unknown) => Promise<void>>(async () => {}),
    sendDocument: vi.fn<(input: unknown) => Promise<void>>(async () => {}),
    answerCallbackQuery: vi.fn<(input: unknown) => Promise<void>>(
      async () => {},
    ),
  };
}

function update(body: unknown, options: { secret?: string; ip?: string } = {}) {
  return new Request("http://localhost/api/webhooks/telegram", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": options.secret ?? SECRET,
      "x-forwarded-for": options.ip ?? IP,
    },
    body: JSON.stringify(body),
  });
}

function messageUpdate(text: string, chatId = CHAT_A, updateId = 1) {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      from: { id: 1, username: "ada" },
      chat: { id: chatId, type: "private" },
      text,
    },
  };
}

function callbackUpdate(data: string, chatId = CHAT_A, updateId = 2) {
  return {
    update_id: updateId,
    callback_query: {
      id: "callback-" + updateId,
      from: { id: 1, username: "ada" },
      message: { chat: { id: chatId, type: "private" } },
      data,
    },
  };
}

async function seedUser(id: string) {
  await db.insert(schema.user).values({
    id,
    name: id,
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedEstimate(userId: string, title: string): Promise<string> {
  const estimateId = await estimates.createEstimate(userId, title);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await estimates.addItem(userId, estimateId, sectionId, {
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli: 10_000,
    unitPriceMinor: 100_000,
  });

  return estimateId;
}

async function bindChat(chatId = CHAT_A) {
  const issued = await link.issueTelegramLinkCode(USER_A);

  await webhook.handleTelegramWebhook(
    update(messageUpdate("/start " + issued.code, chatId)),
    { api: createFakeApi(), sendPdf: async () => ({ ok: true }) },
  );
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  telegramSchema = await import("../../app/lib/db/telegram-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  share = await import("../../app/lib/estimates/share-token.server");
  link = await import("../../app/lib/telegram/link.server");
  webhook = await import("../../app/lib/telegram/webhook.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  const { resetRateLimits } =
    await import("../../app/lib/auth/rate-limit.server");

  resetRateLimits();
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("TELEGRAM_LINK_SECRET", "telegram-test-secret");
  vi.stubEnv("TELEGRAM_MESSAGES_PER_MINUTE", "30");
  vi.stubEnv("TELEGRAM_WEBHOOK_RATE_LIMIT_PER_MINUTE", "1000");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com");
  delete process.env.TELEGRAM_LINK_CODE_TTL_MS;

  await db.delete(notificationsSchema.notificationPreference);
  await db.delete(telegramSchema.telegramLinkCode);
  await db.delete(telegramSchema.telegramLink);
  await db.delete(schema.user);

  await seedUser(USER_A);
  await seedUser(USER_B);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("webhook security", () => {
  it("refuses a missing or wrong webhook secret", async () => {
    const fake: FakeApi = createFakeApi();
    const wrong = await webhook.handleTelegramWebhook(
      update(messageUpdate("/help"), { secret: "wrong" }),
      { api: fake },
    );

    expect(wrong.status).toBe(403);
    expect(fake.sendMessage).not.toHaveBeenCalled();

    const missing = await webhook.handleTelegramWebhook(
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        body: JSON.stringify(messageUpdate("/help")),
      }),
      { api: fake },
    );

    expect(missing.status).toBe(403);
  });

  it("answers a non-POST with 405", async () => {
    const response = await webhook.handleTelegramWebhook(
      new Request("http://localhost/api/webhooks/telegram", { method: "GET" }),
    );

    expect(response.status).toBe(405);
  });
});

describe("linking from the bot", () => {
  it("binds a private chat, enables the channel and logs no chat id", async () => {
    const fake: FakeApi = createFakeApi();
    const logs: string[] = [];

    vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(" "));
    });

    const issued = await link.issueTelegramLinkCode(USER_A);
    const response = await webhook.handleTelegramWebhook(
      update(messageUpdate("/start " + issued.code)),
      { api: fake, sendPdf: async () => ({ ok: true }) },
    );

    expect(response.status).toBe(200);
    await expect(link.getTelegramLinkForChat(CHAT_A)).resolves.toMatchObject({
      userId: USER_A,
    });
    expect(fake.sendMessage.mock.calls[0]?.[0]).toMatchObject({
      chatId: CHAT_A,
      text: expect.stringContaining("Готово"),
    });

    const { getNotificationPreferences } =
      await import("../../app/lib/notifications/preferences.server");

    await expect(getNotificationPreferences(USER_A)).resolves.toMatchObject({
      telegramEnabled: true,
    });

    expect(logs.join("\n")).not.toContain(CHAT_A);
    expect(logs.join("\n")).not.toContain(issued.code);
  });

  it("is idempotent on a repeated /start and refuses a group chat", async () => {
    const fake: FakeApi = createFakeApi();

    await bindChat();
    const issued = await link.issueTelegramLinkCode(USER_A);

    // The first bind consumed the old code; a new code from the same chat is
    // accepted as already linked and still leaves one row.
    const repeated = await webhook.handleTelegramWebhook(
      update(messageUpdate("/start " + issued.code)),
      { api: fake, sendPdf: async () => ({ ok: true }) },
    );

    expect(repeated.status).toBe(200);

    const rows = await db.select().from(telegramSchema.telegramLink);
    expect(rows).toHaveLength(1);

    const groupIssued = await link.issueTelegramLinkCode(USER_B);
    const group = await webhook.handleTelegramWebhook(
      update({
        update_id: 9,
        message: {
          message_id: 9,
          from: { id: 2, username: "bob" },
          chat: { id: "888000111", type: "group" },
          text: "/start " + groupIssued.code,
        },
      }),
      { api: fake, sendPdf: async () => ({ ok: true }) },
    );

    expect(group.status).toBe(200);
    await expect(link.getTelegramLinkForChat("888000111")).resolves.toBeNull();
  });
});

describe("pdf and reminder", () => {
  it("offers owned estimates and sends the chosen PDF", async () => {
    const fake: FakeApi = createFakeApi();
    const sendPdf = vi.fn<(input: unknown) => Promise<{ ok: boolean }>>(
      async () => ({
        ok: true,
      }),
    );
    const estimateId = await seedEstimate(USER_A, "Ремонт кухни");

    await bindChat();

    await webhook.handleTelegramWebhook(
      update(messageUpdate("/pdf", CHAT_A, 3)),
      { api: fake, sendPdf },
    );

    const picker = fake.sendMessage.mock.calls.at(-1)?.[0] as {
      text: string;
      replyMarkup?: { inline_keyboard: { callback_data: string }[][] };
    };

    expect(picker.text).toContain("Выберите смету");
    expect(picker.replyMarkup?.inline_keyboard[0]?.[0]?.callback_data).toBe(
      "pdf:" + estimateId,
    );

    await webhook.handleTelegramWebhook(
      update(callbackUpdate("pdf:" + estimateId, CHAT_A, 4)),
      { api: fake, sendPdf },
    );

    expect(sendPdf).toHaveBeenCalledWith({
      userId: USER_A,
      estimateId,
      chatId: CHAT_A,
      api: fake,
    });
    expect(fake.answerCallbackQuery).toHaveBeenCalledWith({
      callbackQueryId: "callback-4",
      text: "Отправляю PDF.",
    });
  });

  it("does not leak another account's estimate through a callback", async () => {
    const fake: FakeApi = createFakeApi();
    const sendPdf = vi.fn<(input: unknown) => Promise<{ ok: boolean }>>(
      async () => ({
        ok: true,
      }),
    );
    const foreign = await seedEstimate(USER_B, "Чужая смета");

    await bindChat();

    await webhook.handleTelegramWebhook(
      update(callbackUpdate("pdf:" + foreign, CHAT_A, 5)),
      { api: fake, sendPdf },
    );

    expect(sendPdf).not.toHaveBeenCalled();
    expect(fake.answerCallbackQuery).toHaveBeenCalledWith({
      callbackQueryId: "callback-5",
      text: "Смета не найдена.",
    });
  });

  it("prepares a reminder with the active share link", async () => {
    const fake: FakeApi = createFakeApi();
    const estimateId = await seedEstimate(USER_A, "Ремонт кухни");
    const issued = await share.issueShareLink(USER_A, estimateId);

    if (!issued) throw new Error("link not issued");

    await bindChat();

    await webhook.handleTelegramWebhook(
      update(callbackUpdate("remind:" + estimateId, CHAT_A, 6)),
      { api: fake, sendPdf: async () => ({ ok: true }) },
    );

    const reminder = fake.sendMessage.mock.calls.at(-1)?.[0] as {
      text: string;
    };

    expect(reminder.text).toContain("Напоминание заказчику");
    expect(reminder.text).toContain(
      "https://app.example.com/s/" + issued.token,
    );
    expect(reminder.text).toContain("Перешлите");
  });

  it("explains when an estimate has no active share link", async () => {
    const fake: FakeApi = createFakeApi();
    const estimateId = await seedEstimate(USER_A, "Без ссылки");

    await bindChat();

    await webhook.handleTelegramWebhook(
      update(callbackUpdate("remind:" + estimateId, CHAT_A, 7)),
      { api: fake, sendPdf: async () => ({ ok: true }) },
    );

    const message = fake.sendMessage.mock.calls.at(-1)?.[0] as {
      text: string;
    };

    expect(message.text).toContain("нет активной ссылки");
  });
});

describe("commands and limits", () => {
  it("unlinks the chat with /stop", async () => {
    const fake: FakeApi = createFakeApi();

    await bindChat();
    await webhook.handleTelegramWebhook(
      update(messageUpdate("/stop", CHAT_A, 8)),
      { api: fake, sendPdf: async () => ({ ok: true }) },
    );

    await expect(link.getTelegramLinkForChat(CHAT_A)).resolves.toBeNull();
    expect(fake.sendMessage.mock.calls.at(-1)?.[0]).toMatchObject({
      text: expect.stringContaining("отвязан"),
    });
  });

  it("rate limits one chat per minute", async () => {
    const fake: FakeApi = createFakeApi();

    await bindChat();

    const { resetRateLimits } =
      await import("../../app/lib/auth/rate-limit.server");

    resetRateLimits();
    vi.stubEnv("TELEGRAM_MESSAGES_PER_MINUTE", "2");
    fake.sendMessage.mockClear();

    for (let index = 0; index < 3; index += 1) {
      await webhook.handleTelegramWebhook(
        update(messageUpdate("/help", CHAT_A, 10 + index)),
        { api: fake, sendPdf: async () => ({ ok: true }) },
      );
    }

    expect(fake.sendMessage).toHaveBeenCalledTimes(2);
  });
});
