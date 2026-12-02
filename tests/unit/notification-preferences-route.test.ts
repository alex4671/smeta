process.env.DATABASE_URL = ":memory:";

import { eq } from "drizzle-orm";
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
let notificationsSchema: typeof import("../../app/lib/db/notifications-schema");
let runAccountAction: (typeof import("../../app/lib/auth/account.server"))["runAccountAction"];

const session = {
  user: {
    id: "user-1",
    email: "ada@example.com",
    name: "Ada",
    emailVerified: false,
  },
  session: { token: "session-token" },
};

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
}

function request(): Request {
  return new Request("http://localhost/account", { method: "POST" });
}

async function post(fields: Record<string, string>) {
  return runAccountAction(request(), form(fields), session as never);
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  runAccountAction = (await import("../../app/lib/auth/account.server"))
    .runAccountAction;

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(notificationsSchema.notificationPreference);
  await db.delete(schema.user);

  await db.insert(schema.user).values({
    id: "user-1",
    name: "Ada",
    email: "ada@example.com",
    emailVerified: false,
  });
});

async function preferences() {
  const [row] = await db
    .select()
    .from(notificationsSchema.notificationPreference)
    .where(eq(notificationsSchema.notificationPreference.userId, "user-1"));

  return row;
}

describe("account notification preferences", () => {
  it("saves the checked channels and reports success", async () => {
    const outcome = await post({
      intent: "notifications",
      email: "on",
      telegram: "on",
    });

    if (outcome.type !== "result") throw new Error("expected a result");

    expect(outcome.data.ok).toBe("Настройки уведомлений сохранены.");
    await expect(preferences()).resolves.toMatchObject({
      emailEnabled: true,
      telegramEnabled: true,
      pushEnabled: false,
      digestEnabled: false,
    });
  });

  it("clears digest when email is switched off", async () => {
    const outcome = await post({
      intent: "notifications",
      digest: "on",
    });

    if (outcome.type !== "result") throw new Error("expected a result");

    expect(outcome.data.ok).toBe("Настройки уведомлений сохранены.");
    await expect(preferences()).resolves.toMatchObject({
      emailEnabled: false,
      telegramEnabled: false,
      pushEnabled: false,
      digestEnabled: false,
    });
  });

  it("keeps digest when email stays on", async () => {
    await post({
      intent: "notifications",
      email: "on",
      digest: "on",
    });

    await expect(preferences()).resolves.toMatchObject({
      emailEnabled: true,
      digestEnabled: true,
    });
  });
});
