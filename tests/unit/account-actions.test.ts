import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  updateUser: vi.fn<(options: unknown) => Promise<Response>>(),
  changePassword: vi.fn<(options: unknown) => Promise<Response>>(),
  setPassword: vi.fn<(options: unknown) => Promise<Response>>(),
  deleteUser: vi.fn<(options: unknown) => Promise<Response>>(),
  sendVerificationEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

const dbState = vi.hoisted(() => ({
  results: [] as unknown[][],
  current: 0,
}));

const storage = vi.hoisted(() => ({
  createUploadStorageKey: vi.fn<
    (userId: string, section: string, extension: string) => string
  >(
    (userId: string, section: string, extension: string) =>
      `users/${userId}/${section}/generated.${extension}`,
  ),
  saveUploadBytes: vi.fn<(key: string, bytes: Uint8Array) => Promise<void>>(
    async () => {},
  ),
  readUploadBytes: vi.fn<(key: string) => Promise<Buffer | null>>(
    async () => null,
  ),
  isSafeStorageKey: vi.fn<(key: string) => boolean>(
    (key: string) =>
      key.length > 0 &&
      !key.includes("\\") &&
      key
        .split("/")
        .every(
          (segment) =>
            segment.length > 0 && segment !== "." && segment !== "..",
        ),
  ),
  deleteUploadBytes: vi.fn<(key: string) => Promise<void>>(async () => {}),
}));

interface QueryChain extends PromiseLike<unknown[]> {
  from(): QueryChain;
  where(): QueryChain;
  orderBy(): QueryChain;
  limit(): Promise<unknown[]>;
}

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/email-events.server", () => ({
  deliverPasswordChangedEmail: vi.fn<() => Promise<void>>(async () => {}),
}));
vi.mock("../../app/lib/photos/storage.server", () => storage);
vi.mock("../../app/lib/db/db.server", () => ({
  db: {
    select: () => {
      const rows = dbState.results[dbState.current++] ?? [];
      const chain: QueryChain = {
        from: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: async () => rows,
        // oxlint-disable-next-line unicorn/no-thenable -- the drizzle query is awaitable
        then: (onFulfilled, onRejected) =>
          Promise.resolve(rows).then(onFulfilled, onRejected),
      };
      return chain;
    },
  },
}));

import {
  runAccountAction,
  userHasPassword,
} from "../../app/lib/auth/account.server";
import type { Session } from "../../app/lib/auth/auth.server";
import { deliverPasswordChangedEmail } from "../../app/lib/auth/email-events.server";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

const session = {
  user: {
    id: "u1",
    email: "ada@example.com",
    name: "Ada",
    emailVerified: false,
  },
  session: { token: "session-token" },
} as unknown as Session;

const PASSWORD = "password123";
const NEW_PASSWORD = "brandnewpass";

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function request(): Request {
  return new Request("http://localhost/account", { method: "POST" });
}

async function run(values: Record<string, string>, current = session) {
  return runAccountAction(request(), form(values), current);
}

function resultOf(
  outcome: Awaited<ReturnType<typeof runAccountAction>>,
): Extract<Awaited<ReturnType<typeof runAccountAction>>, { type: "result" }> {
  if (outcome.type !== "result") throw new Error("expected a result");
  return outcome;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const passwordForm = {
  intent: "password",
  currentPassword: PASSWORD,
  newPassword: NEW_PASSWORD,
  confirmPassword: NEW_PASSWORD,
};

describe("account action validation", () => {
  beforeEach(() => {
    for (const fn of Object.values(api)) fn.mockReset();
    vi.mocked(deliverPasswordChangedEmail).mockReset();
    for (const fn of Object.values(storage)) fn.mockReset();
    storage.isSafeStorageKey.mockImplementation(
      (key: string) =>
        key.length > 0 &&
        !key.includes("\\") &&
        key
          .split("/")
          .every(
            (segment) =>
              segment.length > 0 && segment !== "." && segment !== "..",
          ),
    );
    dbState.results = [];
    dbState.current = 0;
    resetRateLimits();
  });

  it("rejects an unknown intent", async () => {
    const outcome = resultOf(await run({ intent: "nope" }));

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Неизвестное действие.");
  });

  it("rejects a profile name over the limit without calling Better Auth", async () => {
    const outcome = resultOf(
      await run({ intent: "profile", name: "x".repeat(81) }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Используйте не более 80 символов.");
    expect(api.updateUser).not.toHaveBeenCalled();
  });

  it("saves a profile name", async () => {
    api.updateUser.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = resultOf(await run({ intent: "profile", name: "Ada" }));

    expect(outcome.data.ok).toBe("Профиль обновлён.");
    expect(api.updateUser).toHaveBeenCalledWith(
      expect.objectContaining({ body: { name: "Ada" } }),
    );
  });

  it("changes an existing password, revokes other sessions and notifies the inbox", async () => {
    api.changePassword.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = resultOf(await run(passwordForm));

    expect(outcome.data.ok).toBe(
      "Пароль обновлён. Остальные сессии завершены.",
    );
    expect(api.changePassword).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
          revokeOtherSessions: true,
        },
      }),
    );
    expect(api.setPassword).not.toHaveBeenCalled();
    expect(deliverPasswordChangedEmail).toHaveBeenCalledWith(session.user);
  });

  it("sets a first password for an account that has none", async () => {
    api.setPassword.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = resultOf(
      await run({
        intent: "password",
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );

    expect(outcome.data.ok).toBe(
      "Пароль задан. Теперь можно входить по электронной почте и паролю.",
    );
    expect(api.setPassword).toHaveBeenCalledWith(
      expect.objectContaining({ body: { newPassword: NEW_PASSWORD } }),
    );
    expect(api.changePassword).not.toHaveBeenCalled();
    expect(deliverPasswordChangedEmail).toHaveBeenCalledWith(session.user);
  });

  it("explains that an account already has a password", async () => {
    api.setPassword.mockResolvedValue(
      json(
        { message: "Password already set", code: "PASSWORD_ALREADY_SET" },
        400,
      ),
    );

    const outcome = resultOf(
      await run({
        intent: "password",
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );

    expect(outcome.data.error).toBe(
      "У этого аккаунта уже есть пароль. Обновите страницу, чтобы изменить его.",
    );
    expect(deliverPasswordChangedEmail).not.toHaveBeenCalled();
  });

  it("explains that a credential account is missing", async () => {
    api.changePassword.mockResolvedValue(
      json(
        {
          message: "Credential account not found",
          code: "CREDENTIAL_ACCOUNT_NOT_FOUND",
        },
        400,
      ),
    );

    const outcome = resultOf(await run(passwordForm));

    expect(outcome.data.error).toBe(
      "У этого аккаунта ещё нет пароля. Обновите страницу, чтобы задать его.",
    );
  });

  it("asks for a fresh sign-in when the session expired", async () => {
    api.changePassword.mockResolvedValue(
      json({ message: "Session expired", code: "SESSION_EXPIRED" }, 401),
    );

    const outcome = resultOf(await run(passwordForm));

    expect(outcome.data.error).toBe("Войдите заново, чтобы продолжить.");
  });

  it("applies the password policy before calling Better Auth", async () => {
    const outcome = resultOf(
      await run({
        intent: "password",
        currentPassword: PASSWORD,
        newPassword: "short",
        confirmPassword: "short",
      }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Используйте не менее 8 символов.");
    expect(api.changePassword).not.toHaveBeenCalled();
    expect(api.setPassword).not.toHaveBeenCalled();
  });

  it("rejects a password confirmation that does not match", async () => {
    const outcome = resultOf(
      await run({
        ...passwordForm,
        confirmPassword: "different",
      }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Пароли не совпадают.");
    expect(api.changePassword).not.toHaveBeenCalled();
  });

  it("requires the password before deleting an account that has one", async () => {
    dbState.results = [[{ id: "credential" }]];

    const outcome = resultOf(await run({ intent: "delete", password: "" }));

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Введите пароль, чтобы удалить аккаунт.");
    expect(api.deleteUser).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation to delete an OAuth-only account", async () => {
    dbState.results = [[]];

    const outcome = resultOf(await run({ intent: "delete", password: "" }));

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Подтвердите, что хотите удалить аккаунт.");
    expect(api.deleteUser).not.toHaveBeenCalled();
  });

  it("deletes an OAuth-only account without a password body", async () => {
    dbState.results = [[]];
    api.deleteUser.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = await run({
      intent: "delete",
      confirmDelete: "yes",
    });

    if (outcome.type !== "redirect") throw new Error("expected a redirect");
    expect(api.deleteUser).toHaveBeenCalledWith(
      expect.objectContaining({ body: {} }),
    );
  });

  it("blames the password when deletion is refused for it", async () => {
    dbState.results = [[{ id: "credential" }]];
    api.deleteUser.mockResolvedValue(
      json({ message: "Invalid password", code: "INVALID_PASSWORD" }, 400),
    );

    const outcome = resultOf(
      await run({ intent: "delete", password: "wrong" }),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Текущий пароль указан неверно.");
  });

  it("deletes the account and sends the browser home", async () => {
    dbState.results = [[{ id: "credential" }]];
    api.deleteUser.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = await run({ intent: "delete", password: PASSWORD });

    if (outcome.type !== "redirect") throw new Error("expected a redirect");
    expect(outcome.response.status).toBe(302);
    expect(
      new URL(outcome.response.headers.get("location")!, "http://localhost")
        .pathname,
    ).toBe("/");
    expect(api.deleteUser).toHaveBeenCalledWith(
      expect.objectContaining({ body: { password: PASSWORD } }),
    );
  });

  it("removes an account's photo and floor-plan files after deletion", async () => {
    dbState.results = [
      [{ id: "credential" }],
      [{ storageKey: "photo-1.jpg" }],
      [{ storageKey: "plan-1.pdf" }, { storageKey: null }],
    ];
    api.deleteUser.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = await run({ intent: "delete", password: PASSWORD });

    if (outcome.type !== "redirect") throw new Error("expected a redirect");
    expect(storage.deleteUploadBytes).toHaveBeenCalledTimes(2);
    expect(storage.deleteUploadBytes).toHaveBeenCalledWith("photo-1.jpg");
    expect(storage.deleteUploadBytes).toHaveBeenCalledWith("plan-1.pdf");
  });

  it("uploads an avatar under the owner's avatar folder", async () => {
    api.updateUser.mockResolvedValue(new Response(null, { status: 200 }));
    const formData = new FormData();

    formData.set("intent", "upload-avatar");
    formData.set(
      "avatar",
      new File(
        [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
        "avatar.png",
        { type: "image/png" },
      ),
    );

    const outcome = resultOf(
      await runAccountAction(request(), formData, session),
    );

    expect(outcome.status).toBe(200);
    expect(outcome.data.ok).toBe("Аватар обновлён.");
    expect(storage.saveUploadBytes).toHaveBeenCalledWith(
      "users/u1/avatar/generated.png",
      expect.any(Uint8Array),
    );
    expect(api.updateUser).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { image: "users/u1/avatar/generated.png" },
      }),
    );
  });

  it("rejects a non-image avatar without touching storage", async () => {
    const formData = new FormData();

    formData.set("intent", "upload-avatar");
    formData.set(
      "avatar",
      new File([Uint8Array.from([0x47, 0x49, 0x46])], "avatar.gif", {
        type: "image/gif",
      }),
    );

    const outcome = resultOf(
      await runAccountAction(request(), formData, session),
    );

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Аватар должен быть PNG или JPEG.");
    expect(storage.saveUploadBytes).not.toHaveBeenCalled();
    expect(api.updateUser).not.toHaveBeenCalled();
  });

  it("replaces and deletes a stored avatar", async () => {
    const withAvatar = {
      ...session,
      user: { ...session.user, image: "users/u1/avatar/old.png" },
    } as unknown as Session;
    api.updateUser.mockResolvedValue(new Response(null, { status: 200 }));

    const deleted = resultOf(
      await runAccountAction(
        request(),
        form({ intent: "delete-avatar" }),
        withAvatar,
      ),
    );

    expect(deleted.data.ok).toBe("Аватар удалён.");
    expect(api.updateUser).toHaveBeenCalledWith(
      expect.objectContaining({ body: { image: null } }),
    );
    expect(storage.deleteUploadBytes).toHaveBeenCalledWith(
      "users/u1/avatar/old.png",
    );
  });

  it("removes the account's avatar file after deletion", async () => {
    dbState.results = [
      [{ id: "credential" }],
      [],
      [],
      [{ image: "users/u1/avatar/a.png" }],
    ];
    api.deleteUser.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = await run({
      intent: "delete",
      password: PASSWORD,
    });

    expect(outcome.type).toBe("redirect");
    expect(storage.deleteUploadBytes).toHaveBeenCalledWith(
      "users/u1/avatar/a.png",
    );
  });

  it("does not resend a verification link for a verified address", async () => {
    const verified = {
      ...session,
      user: { ...session.user, emailVerified: true },
    } as Session;

    const outcome = resultOf(
      await run({ intent: "resend-verification" }, verified),
    );

    expect(outcome.data.ok).toBe("Ваша почта уже подтверждена.");
    expect(api.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it("resends the verification link for an unverified address", async () => {
    api.sendVerificationEmail.mockResolvedValue(
      new Response(null, { status: 200 }),
    );

    const outcome = resultOf(await run({ intent: "resend-verification" }));

    expect(outcome.data.ok).toBe("Письмо для подтверждения отправлено.");
    expect(api.sendVerificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ email: "ada@example.com" }),
      }),
    );
  });
});

describe("userHasPassword", () => {
  beforeEach(() => {
    dbState.results = [];
    dbState.current = 0;
  });

  it("is true when a credential account stores a password", async () => {
    dbState.results = [[{ id: "credential" }]];

    await expect(userHasPassword("u1")).resolves.toBe(true);
  });

  it("is false for an OAuth-only account", async () => {
    dbState.results = [[]];

    await expect(userHasPassword("u1")).resolves.toBe(false);
  });
});
