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
let telegramSchema: typeof import("../../app/lib/db/telegram-schema");
let link: typeof import("../../app/lib/telegram/link.server");

const USER_A = "user-a";
const USER_B = "user-b";

async function seedUser(id: string) {
  await db.insert(schema.user).values({
    id,
    name: id,
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function issue(userId: string, now?: Date) {
  return link.issueTelegramLinkCode(userId, now);
}

function bind(input: {
  code: string;
  chatId: string;
  chatType?: string;
  username?: string;
  now?: Date;
}) {
  return link.bindTelegramChat({
    code: input.code,
    chatId: input.chatId,
    chatType: input.chatType ?? "private",
    username: input.username ?? null,
    now: input.now,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  telegramSchema = await import("../../app/lib/db/telegram-schema");
  link = await import("../../app/lib/telegram/link.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  vi.stubEnv("TELEGRAM_LINK_SECRET", "telegram-test-secret");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com");
  delete process.env.TELEGRAM_LINK_CODE_TTL_MS;

  await db.delete(telegramSchema.telegramLinkCode);
  await db.delete(telegramSchema.telegramLink);
  await db.delete(schema.user);

  await seedUser(USER_A);
  await seedUser(USER_B);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("issuing a linking code", () => {
  it("stores only a hash and an expiry, never the code itself", async () => {
    const issued = await issue(USER_A, new Date("2026-12-03T10:00:00.000Z"));
    const rows = await db
      .select()
      .from(telegramSchema.telegramLinkCode)
      .where(eq(telegramSchema.telegramLinkCode.userId, USER_A));

    expect(rows).toHaveLength(1);
    expect(rows[0]?.codeHash).not.toContain(issued.code);
    expect(rows[0]?.codeHash).not.toBe(issued.code);
    expect(rows[0]?.expiresAt).toEqual(new Date("2026-12-03T10:15:00.000Z"));
    expect(issued.formattedCode).toBe(
      issued.code.slice(0, 5) + "-" + issued.code.slice(5),
    );

    await expect(link.getTelegramLinkStatus(USER_A)).resolves.toMatchObject({
      linked: false,
    });
  });

  it("replaces the previous unused code", async () => {
    const first = await issue(USER_A);
    const second = await issue(USER_A);
    const rows = await db.select().from(telegramSchema.telegramLinkCode);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.codeHash).not.toBe(first.code);

    await expect(bind({ code: first.code, chatId: "111" })).resolves.toEqual({
      ok: false,
      reason: "invalid_code",
    });
    await expect(
      bind({ code: second.code, chatId: "111" }),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe("binding a chat", () => {
  it("links the chat, consumes the code and stores the id encrypted", async () => {
    const issued = await issue(USER_A);
    const bound = await bind({
      code: issued.code.toLowerCase(),
      chatId: "123456789",
      username: "@ada",
      now: new Date("2026-12-03T10:01:00.000Z"),
    });

    expect(bound).toEqual({
      ok: true,
      userId: USER_A,
      alreadyLinked: false,
    });
    await expect(link.getTelegramLinkStatus(USER_A)).resolves.toMatchObject({
      linked: true,
      username: "ada",
    });

    const [row] = await db.select().from(telegramSchema.telegramLink);

    expect(row?.chatIdCiphertext).not.toContain("123456789");
    expect(row?.chatHash).not.toContain("123456789");
    await expect(link.getTelegramLinkForUser(USER_A)).resolves.toMatchObject({
      chatId: "123456789",
      username: "ada",
    });
    await expect(
      link.getTelegramLinkForChat("123456789"),
    ).resolves.toMatchObject({ userId: USER_A });

    const codes = await db.select().from(telegramSchema.telegramLinkCode);
    expect(codes[0]?.usedAt).toBeInstanceOf(Date);
  });

  it("is idempotent for a repeated /start from the same chat", async () => {
    const issued = await issue(USER_A);

    await bind({ code: issued.code, chatId: "111" });
    const repeated = await bind({ code: issued.code, chatId: "111" });
    const rows = await db.select().from(telegramSchema.telegramLink);

    expect(repeated).toEqual({
      ok: true,
      userId: USER_A,
      alreadyLinked: true,
    });
    expect(rows).toHaveLength(1);
  });

  it("refuses a spent code from another chat", async () => {
    const issued = await issue(USER_A);

    await bind({ code: issued.code, chatId: "111" });
    await expect(bind({ code: issued.code, chatId: "222" })).resolves.toEqual({
      ok: false,
      reason: "used_code",
    });
    await expect(link.getTelegramLinkForChat("222")).resolves.toBeNull();
  });

  it("refuses an expired code", async () => {
    const issued = await issue(USER_A, new Date("2026-12-03T10:00:00.000Z"));
    const result = await bind({
      code: issued.code,
      chatId: "111",
      now: new Date("2026-12-03T10:15:01.000Z"),
    });

    expect(result).toEqual({ ok: false, reason: "expired_code" });
    await expect(link.getTelegramLinkStatus(USER_A)).resolves.toMatchObject({
      linked: false,
    });
  });

  it("refuses an unknown or malformed code", async () => {
    await expect(bind({ code: "AAAAA-AAAAA", chatId: "111" })).resolves.toEqual(
      { ok: false, reason: "invalid_code" },
    );
    await expect(bind({ code: "short", chatId: "111" })).resolves.toEqual({
      ok: false,
      reason: "invalid_code",
    });
  });

  it("refuses a chat that already belongs to another account", async () => {
    const first = await issue(USER_A);
    const second = await issue(USER_B);

    await bind({ code: first.code, chatId: "111" });
    await expect(bind({ code: second.code, chatId: "111" })).resolves.toEqual({
      ok: false,
      reason: "chat_taken",
    });
    await expect(link.getTelegramLinkForChat("111")).resolves.toMatchObject({
      userId: USER_A,
    });
  });

  it("replaces the old chat when the same user links a new one", async () => {
    const first = await issue(USER_A);
    const second = await issue(USER_A);

    await bind({ code: first.code, chatId: "111" });
    await bind({ code: second.code, chatId: "222" });

    const rows = await db.select().from(telegramSchema.telegramLink);

    expect(rows).toHaveLength(1);
    await expect(link.getTelegramLinkForChat("111")).resolves.toBeNull();
    await expect(link.getTelegramLinkForChat("222")).resolves.toMatchObject({
      userId: USER_A,
    });
  });

  it("refuses a group chat", async () => {
    const issued = await issue(USER_A);

    await expect(
      bind({ code: issued.code, chatId: "111", chatType: "group" }),
    ).resolves.toEqual({ ok: false, reason: "not_private" });
    await expect(link.getTelegramLinkStatus(USER_A)).resolves.toMatchObject({
      linked: false,
    });
  });
});

describe("unlinking", () => {
  it("removes the user's link and reports the owner by chat", async () => {
    const issued = await issue(USER_A);

    await bind({ code: issued.code, chatId: "111" });
    await expect(link.unlinkTelegramByChat("111")).resolves.toBe(USER_A);
    await expect(link.getTelegramLinkStatus(USER_A)).resolves.toMatchObject({
      linked: false,
    });
    await expect(link.unlinkTelegramByChat("111")).resolves.toBeNull();
  });

  it("removes the link from the settings side", async () => {
    const issued = await issue(USER_A);

    await bind({ code: issued.code, chatId: "111" });
    await expect(link.unlinkTelegram(USER_A)).resolves.toBe(true);
    await expect(link.unlinkTelegram(USER_A)).resolves.toBe(false);
  });
});
