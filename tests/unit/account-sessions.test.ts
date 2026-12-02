import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  revokeSession: vi.fn<(options: unknown) => Promise<Response>>(),
  revokeOtherSessions: vi.fn<(options: unknown) => Promise<Response>>(),
}));

const state = vi.hoisted(() => ({
  queries: [] as unknown[][],
  current: 0,
}));

interface QueryChain {
  from(): QueryChain;
  where(): QueryChain;
  orderBy(): QueryChain;
  limit(): Promise<unknown[]>;
}

vi.mock("../../app/lib/db/db.server", () => ({
  db: {
    select: () => {
      const rows = state.queries[state.current++] ?? [];
      const chain: QueryChain = {
        from: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: async () => rows,
      };
      return chain;
    },
  },
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/email-events.server", () => ({
  deliverPasswordChangedEmail: vi.fn<() => Promise<void>>(async () => {}),
}));

import {
  listSessionsForUser,
  runAccountAction,
} from "../../app/lib/auth/account.server";
import type { Session } from "../../app/lib/auth/auth.server";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

const session = {
  user: { id: "u1", email: "ada@example.com", name: "Ada" },
  session: { token: "session-token" },
} as unknown as Session;

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function request(): Request {
  return new Request("http://localhost/account", { method: "POST" });
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "s1",
    token: "session-token",
    userAgent: "Chrome",
    ipAddress: "203.0.113.9",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    expiresAt: new Date("2030-01-01T00:00:00Z"),
    ...overrides,
  };
}

async function revoke(sessionId: string) {
  const outcome = await runAccountAction(
    request(),
    form({ intent: "revoke-session", sessionId }),
    session,
  );

  if (outcome.type !== "result") throw new Error("expected a result");
  return outcome;
}

describe("listSessionsForUser", () => {
  beforeEach(() => {
    state.queries = [];
    state.current = 0;
  });

  it("marks the current device and never returns its token", async () => {
    state.queries = [[row()]];

    const sessions = await listSessionsForUser("u1", "session-token");

    expect(state.current).toBe(1);
    expect(sessions).toEqual([
      {
        id: "s1",
        userAgent: "Chrome",
        ipAddress: "203.0.113.9",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        expiresAt: new Date("2030-01-01T00:00:00Z"),
        isCurrent: true,
      },
    ]);
    expect("token" in sessions[0]!).toBe(false);
  });

  it("appends the current device when it falls outside the newest page", async () => {
    state.queries = [[row({ id: "s2", token: "other-token" })], [row()]];

    const sessions = await listSessionsForUser("u1", "session-token");

    expect(state.current).toBe(2);
    expect(sessions.map((entry) => entry.isCurrent)).toEqual([false, true]);
    expect(sessions.at(-1)?.id).toBe("s1");
  });

  it("does not invent a current row when the lookup finds none", async () => {
    state.queries = [[row({ id: "s2", token: "other-token" })], []];

    const sessions = await listSessionsForUser("u1", "session-token");

    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.isCurrent).toBe(false);
  });
});

describe("revoking a session", () => {
  beforeEach(() => {
    api.revokeSession.mockReset();
    api.revokeOtherSessions.mockReset();
    state.queries = [];
    state.current = 0;
    resetRateLimits();
  });

  it("rejects a request without a session id", async () => {
    const outcome = await revoke("");

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe("Неизвестная сессия.");
    expect(state.current).toBe(0);
  });

  it("reports a session that is not on this account", async () => {
    state.queries = [[]];

    const outcome = await revoke("missing");

    expect(outcome.status).toBe(404);
    expect(outcome.data.error).toBe("Эта сессия больше не существует.");
    expect(api.revokeSession).not.toHaveBeenCalled();
  });

  it("refuses to revoke the current session through this action", async () => {
    state.queries = [[row()]];

    const outcome = await revoke("s1");

    expect(outcome.status).toBe(400);
    expect(outcome.data.error).toBe(
      "Чтобы завершить текущую сессию, используйте «Выйти».",
    );
    expect(api.revokeSession).not.toHaveBeenCalled();
  });

  it("revokes the other device by token", async () => {
    state.queries = [[row({ id: "s2", token: "other-token" })]];
    api.revokeSession.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = await revoke("s2");

    expect(outcome.data.ok).toBe("Сессия завершена.");
    expect(api.revokeSession).toHaveBeenCalledWith(
      expect.objectContaining({ body: { token: "other-token" } }),
    );
  });

  it("keeps a failed revocation generic", async () => {
    state.queries = [[row({ id: "s2", token: "other-token" })]];
    api.revokeSession.mockRejectedValue(new Error("database busy"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const outcome = await revoke("s2");

    expect(outcome.status).toBe(502);
    expect(outcome.data.error).toBe("Что-то пошло не так. Попробуйте ещё раз.");
  });

  it("signs out every other session", async () => {
    api.revokeOtherSessions.mockResolvedValue(
      new Response(null, { status: 200 }),
    );

    const outcome = await runAccountAction(
      request(),
      form({ intent: "revoke-others" }),
      session,
    );

    if (outcome.type !== "result") throw new Error("expected a result");
    expect(outcome.data.ok).toBe("Все остальные сессии завершены.");
    expect(api.revokeOtherSessions).toHaveBeenCalledOnce();
  });
});
