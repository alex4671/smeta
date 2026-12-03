process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../app/lib/auth/auth.server", () => ({
  auth: { api: {} },
}));

vi.mock("../../app/lib/auth/email-events.server", () => ({
  deliverPasswordChangedEmail: vi.fn<() => Promise<void>>(async () => {}),
  deliverPasswordResetEmail: vi.fn<() => Promise<void>>(async () => {}),
  deliverVerificationEmail: vi.fn<() => Promise<void>>(async () => {}),
}));

type Db = (typeof import("../../app/lib/db/db.server"))["db"];

let db: Db;
let schema: typeof import("../../app/lib/db/schema");
let telegramSchema: typeof import("../../app/lib/db/telegram-schema");
let account: typeof import("../../app/lib/auth/account.server");
let link: typeof import("../../app/lib/telegram/link.server");

const USER = "user-1";
const session = {
  user: {
    id: USER,
    email: "ada@example.com",
    name: "Ada",
    emailVerified: false,
  },
  session: { token: "session-token" },
};

function post(fields: Record<string, string>) {
  const form = new FormData();

  for (const [name, value] of Object.entries(fields)) form.set(name, value);

  return account.runAccountAction(
    new Request("http://localhost/account", { method: "POST" }),
    form,
    session as never,
  );
}

function resultData(outcome: Awaited<ReturnType<typeof post>>) {
  if (outcome.type !== "result") throw new Error("expected a result");

  return outcome.data;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  telegramSchema = await import("../../app/lib/db/telegram-schema");
  account = await import("../../app/lib/auth/account.server");
  link = await import("../../app/lib/telegram/link.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  const { resetRateLimits } =
    await import("../../app/lib/auth/rate-limit.server");

  resetRateLimits();
  vi.stubEnv("TELEGRAM_LINK_SECRET", "telegram-test-secret");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com");
  delete process.env.TELEGRAM_LINK_CODES_PER_HOUR;

  await db.delete(telegramSchema.telegramLinkCode);
  await db.delete(telegramSchema.telegramLink);
  await db.delete(schema.user);

  await db.insert(schema.user).values({
    id: USER,
    name: "Ada",
    email: "ada@example.com",
    emailVerified: false,
  });
});

describe("telegram settings actions", () => {
  it("issues one display code and stores only its hash", async () => {
    const outcome = await post({ intent: "telegram-link" });
    const data = resultData(outcome);

    expect(data.ok).toBe("Код для привязки Telegram создан.");
    expect(data.telegramCode).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);

    const rows = await db.select().from(telegramSchema.telegramLinkCode);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.codeHash).not.toContain(data.telegramCode ?? "");
    await expect(link.getTelegramLinkStatus(USER)).resolves.toMatchObject({
      linked: false,
    });
  });

  it("rate limits code issuance", async () => {
    vi.stubEnv("TELEGRAM_LINK_CODES_PER_HOUR", "2");

    expect(
      resultData(await post({ intent: "telegram-link" })).ok,
    ).toBeDefined();
    expect(
      resultData(await post({ intent: "telegram-link" })).ok,
    ).toBeDefined();

    const blocked = resultData(await post({ intent: "telegram-link" }));

    expect(blocked.error).toContain("Слишком много");
  });

  it("unlinks from the settings page", async () => {
    const issued = await link.issueTelegramLinkCode(USER);

    await link.bindTelegramChat({
      code: issued.code,
      chatId: "777000111",
      chatType: "private",
    });

    const data = resultData(await post({ intent: "telegram-unlink" }));

    expect(data.ok).toBe("Telegram отвязан.");
    await expect(link.getTelegramLinkStatus(USER)).resolves.toMatchObject({
      linked: false,
    });
  });
});
