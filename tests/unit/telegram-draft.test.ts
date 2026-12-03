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

import type { AiProvider } from "../../app/lib/ai/provider";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type Schema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type TelegramSchema = typeof import("../../app/lib/db/telegram-schema");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");

let db: Db;
let schema: Schema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let aiSchema: AiSchema;
let telegramSchema: TelegramSchema;
let notificationsSchema: NotificationsSchema;
let estimates: typeof import("../../app/lib/estimates/estimates.server");
let priceItems: typeof import("../../app/lib/price-list/price-items.server");
let ai: typeof import("../../app/lib/ai/ai.server");
let link: typeof import("../../app/lib/telegram/link.server");
let webhook: typeof import("../../app/lib/telegram/webhook.server");

const USER_A = "user-a";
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

function update(
  body: unknown,
  options: { secret?: string; ip?: string } = {},
): Request {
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

function messageUpdate(input: {
  text?: string;
  chatId?: string;
  updateId?: number;
  messageId?: number;
  voice?: { file_id: string; duration?: number; mime_type?: string };
}) {
  return {
    update_id: input.updateId ?? 1,
    message: {
      message_id: input.messageId ?? input.updateId ?? 1,
      from: { id: 1, username: "ada" },
      chat: { id: input.chatId ?? CHAT_A, type: "private" },
      ...(input.text === undefined ? {} : { text: input.text }),
      ...(input.voice === undefined ? {} : { voice: input.voice }),
    },
  };
}

function fakeProvider(
  lines: Awaited<ReturnType<AiProvider["draftEstimate"]>>["lines"],
  questions: string[] = [],
): {
  provider: AiProvider;
  draftEstimate: ReturnType<typeof vi.fn>;
} {
  const draftEstimate = vi.fn<AiProvider["draftEstimate"]>(async () => ({
    title: "Ремонт кухни",
    questions,
    lines,
    usage: { inputTokens: 1_000, outputTokens: 500 },
  }));

  return {
    draftEstimate,
    provider: {
      id: "local",
      model: "fake-model",
      draftEstimate,
      parsePriceList: async () => ({
        supported: false as const,
        reason: "later ticket",
      }),
      auditEstimate: async () => ({
        supported: false as const,
        reason: "later ticket",
      }),
      parseFloorPlan: async () => ({
        supported: false as const,
        reason: "later ticket",
      }),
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

async function createPriceItem() {
  const result = await priceItems.createPriceItem(USER_A, {
    kind: "work",
    name: "Шпаклёвка стен",
    unit: "м²",
    priceMinor: 30_000,
    costMinor: 12_000,
    category: "Отделка",
    sku: null,
    supplier: null,
  });

  if (!result.ok) throw new Error("price item not created");

  return result.id;
}

function knownLine(priceItemId: string) {
  return {
    priceItemId,
    kind: "work" as const,
    name: "Шпаклёвка стен",
    unit: "м²",
    quantityMilli: 20_000,
    section: "Отделка",
  };
}

async function bindChat(api: FakeApi = createFakeApi()) {
  const issued = await link.issueTelegramLinkCode(USER_A);

  await webhook.handleTelegramWebhook(
    update(messageUpdate({ text: "/start " + issued.code })),
    { api, sendPdf: async () => ({ ok: true }) },
  );
}

async function sendText(
  api: FakeApi,
  provider: AiProvider,
  text: string,
  updateId = 1,
) {
  return webhook.handleTelegramWebhook(
    update(
      messageUpdate({
        text,
        updateId,
        messageId: updateId,
      }),
    ),
    { api, provider, sendPdf: async () => ({ ok: true }) },
  );
}

async function lastText(api: FakeApi): Promise<string> {
  const input = api.sendMessage.mock.calls.at(-1)?.[0] as
    | { text?: string }
    | undefined;

  return input?.text ?? "";
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceListSchema = await import("../../app/lib/db/price-list-schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  telegramSchema = await import("../../app/lib/db/telegram-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");
  ai = await import("../../app/lib/ai/ai.server");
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
  vi.stubEnv("TELEGRAM_DRAFTS_PER_HOUR", "20");
  vi.stubEnv("TELEGRAM_WEBHOOK_RATE_LIMIT_PER_MINUTE", "1000");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com");
  delete process.env.TELEGRAM_LINK_CODE_TTL_MS;
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.AI_API_KEY;

  await db.delete(telegramSchema.telegramDraftRequest);
  await db.delete(telegramSchema.telegramLinkCode);
  await db.delete(telegramSchema.telegramLink);
  await db.delete(notificationsSchema.notificationPreference);
  await db.delete(aiSchema.aiCall);
  await db.delete(estimatesSchema.estimate);
  await db.delete(priceListSchema.priceItem);
  await db.delete(schema.user);

  await seedUser(USER_A);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("draft from text", () => {
  it("creates an AI draft with catalogue prices, a review marker and an editor link", async () => {
    const api = createFakeApi();
    const itemId = await createPriceItem();
    const { provider, draftEstimate } = fakeProvider(
      [knownLine(itemId)],
      ["Какая площадь?"],
    );

    await bindChat(api);
    api.sendMessage.mockClear();

    const response = await sendText(api, provider, "Шпаклёвка стен 20 м²", 10);

    expect(response.status).toBe(200);
    expect(draftEstimate).toHaveBeenCalledTimes(1);

    const rows = await estimates.listEstimates(USER_A);
    expect(rows).toHaveLength(1);

    const detail = await estimates.getEstimateForUser(USER_A, rows[0]!.id);
    expect(detail).toMatchObject({
      title: "Ремонт кухни",
      status: "draft",
      sentAt: null,
      approvedAt: null,
      totalMinor: 600_000,
    });
    expect(detail?.sections.flatMap((section) => section.items)).toMatchObject([
      {
        name: "Шпаклёвка стен",
        unit: "м²",
        quantityMilli: 20_000,
        unitPriceMinor: 30_000,
      },
    ]);
    await expect(
      estimates.isAiGeneratedEstimate(USER_A, rows[0]!.id),
    ).resolves.toBe(true);

    const text = await lastText(api);
    expect(text).toContain("ИИ-черновик");
    expect(text).toContain("проверьте");
    expect(text).toContain("Заказчику ничего не отправлено");
    expect(text).toContain("https://app.example.com/estimates/" + rows[0]!.id);

    // A final Telegram pass spends one quota unit, unlike a web clarification.
    await expect(ai.getAiQuota(USER_A)).resolves.toMatchObject({
      limit: 3,
      used: 1,
      remaining: 2,
    });
  });

  it("adds an unknown line with price 0 and says so instead of inventing money", async () => {
    const api = createFakeApi();
    const { provider } = fakeProvider([
      {
        priceItemId: null,
        kind: "work",
        name: "Монтаж двери",
        unit: "шт.",
        quantityMilli: 2_000,
        section: "Новые позиции",
      },
    ]);

    await bindChat(api);
    api.sendMessage.mockClear();

    await sendText(api, provider, "Монтаж двери 2 шт.", 11);

    const rows = await estimates.listEstimates(USER_A);
    const detail = await estimates.getEstimateForUser(USER_A, rows[0]!.id);
    expect(detail?.sections.flatMap((section) => section.items)).toMatchObject([
      { name: "Монтаж двери", unitPriceMinor: 0, quantityMilli: 2_000 },
    ]);

    const text = await lastText(api);
    expect(text).toContain("Новых позиций без цены: 1");
    expect(text).toContain("с ценой 0");
  });

  it("refuses the draft when the monthly AI quota is spent without calling the model", async () => {
    const api = createFakeApi();
    const itemId = await createPriceItem();
    const { provider, draftEstimate } = fakeProvider([knownLine(itemId)]);

    for (let index = 0; index < 3; index += 1) {
      await ai.recordAiCall({
        userId: USER_A,
        kind: "draft",
        provider: "local",
        model: "fake-model",
        status: "ok",
        charged: true,
        inputTokens: 1,
        outputTokens: 1,
        costMicros: 1,
        durationMs: 1,
      });
    }

    await bindChat(api);
    api.sendMessage.mockClear();

    await sendText(api, provider, "Шпаклёвка стен 20 м²", 12);

    expect(draftEstimate).not.toHaveBeenCalled();
    await expect(estimates.listEstimates(USER_A)).resolves.toEqual([]);
    expect(await lastText(api)).toContain("Лимит ИИ-черновиков");
  });

  it("explains the estimate limit without creating a fourth estimate", async () => {
    const api = createFakeApi();
    const itemId = await createPriceItem();
    const { provider } = fakeProvider([knownLine(itemId)]);

    await bindChat(api);
    for (let index = 0; index < 3; index += 1) {
      await estimates.createEstimate(USER_A, "Смета " + (index + 1));
    }
    api.sendMessage.mockClear();

    await sendText(api, provider, "Шпаклёвка стен 20 м²", 13);

    await expect(estimates.listEstimates(USER_A)).resolves.toHaveLength(3);
    expect(await lastText(api)).toContain("до 3 смет");
  });
});

describe("idempotency, linking and limits", () => {
  it("does not create a second estimate when Telegram replays or the text repeats", async () => {
    const api = createFakeApi();
    const itemId = await createPriceItem();
    const { provider, draftEstimate } = fakeProvider([knownLine(itemId)]);

    await bindChat(api);
    api.sendMessage.mockClear();

    await sendText(api, provider, "Шпаклёвка стен 20 м²", 20);
    // Same update id, then the same text under a new id: both must resolve to
    // the first draft instead of a quiet second estimate.
    await sendText(api, provider, "Шпаклёвка стен 20 м²", 20);
    await sendText(api, provider, "Шпаклёвка стен 20 м²", 21);

    expect(draftEstimate).toHaveBeenCalledTimes(1);

    const rows = await estimates.listEstimates(USER_A);
    expect(rows).toHaveLength(1);
    expect(await lastText(api)).toContain(
      "https://app.example.com/estimates/" + rows[0]!.id,
    );
  });

  it("asks for a linked account before doing any draft work", async () => {
    const api = createFakeApi();
    const { provider, draftEstimate } = fakeProvider([]);

    await sendText(api, provider, "Ремонт кухни 12 м²", 30);

    expect(draftEstimate).not.toHaveBeenCalled();
    await expect(estimates.listEstimates(USER_A)).resolves.toEqual([]);
    expect(await lastText(api)).toContain("привяжите аккаунт");
  });

  it("answers a voice message honestly and never imitates recognition", async () => {
    const api = createFakeApi();
    const { provider, draftEstimate } = fakeProvider([]);

    await bindChat(api);
    api.sendMessage.mockClear();

    await webhook.handleTelegramWebhook(
      update(
        messageUpdate({
          updateId: 40,
          voice: {
            file_id: "voice-file",
            duration: 12,
            mime_type: "audio/ogg",
          },
        }),
      ),
      { api, provider, sendPdf: async () => ({ ok: true }) },
    );

    expect(draftEstimate).not.toHaveBeenCalled();
    await expect(estimates.listEstimates(USER_A)).resolves.toEqual([]);
    expect(await lastText(api)).toContain(
      "Голосовые сообщения пока не поддерживаются",
    );
    expect(await lastText(api)).toContain("текстом");
  });

  it("rate limits drafts per chat before the model is called", async () => {
    const api = createFakeApi();
    const itemId = await createPriceItem();
    const { provider, draftEstimate } = fakeProvider([knownLine(itemId)]);

    await bindChat(api);
    vi.stubEnv("TELEGRAM_DRAFTS_PER_HOUR", "2");
    api.sendMessage.mockClear();

    await sendText(api, provider, "Шпаклёвка стен 20 м²", 50);
    await sendText(api, provider, "Покраска стен 20 м²", 51);
    await sendText(api, provider, "Укладка плитки 5 м²", 52);

    expect(draftEstimate).toHaveBeenCalledTimes(2);
    expect(await lastText(api)).toContain("Слишком много черновиков");
  });
});
