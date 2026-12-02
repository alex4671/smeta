import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  requestPasswordReset: vi.fn<(options: unknown) => Promise<Response>>(),
  resetPassword: vi.fn<(options: unknown) => Promise<Response>>(),
}));

const state = vi.hoisted(() => ({
  queries: [] as unknown[][],
  current: 0,
}));

interface QueryChain {
  from(): QueryChain;
  where(): QueryChain;
  limit(): Promise<unknown[]>;
}

vi.mock("../../app/lib/db/db.server", () => ({
  db: {
    select: () => {
      const rows = state.queries[state.current++] ?? [];
      const chain: QueryChain = {
        from: () => chain,
        where: () => chain,
        limit: async () => rows,
      };
      return chain;
    },
  },
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import type { PasswordResetPhase } from "../../app/lib/auth/password-reset.server";
import {
  checkResetToken,
  requestPasswordReset,
  requestPasswordResetPhase,
  resetPassword,
  resetSubmitPhase,
  RESET_TOKEN_PREFIX,
} from "../../app/lib/auth/password-reset.server";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

const PASSWORD = "password123";
const NOW = new Date("2026-05-01T00:00:00Z");
const LIVE_EXPIRY = new Date(NOW.getTime() + 30 * 60 * 1000);

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function request(): Request {
  return new Request("http://localhost/reset-password", { method: "POST" });
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function phaseLogs(): Array<Record<string, unknown>> {
  return logged
    .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
    .filter((entry) => entry.scope === "state-machine");
}

let logged: unknown[][] = [];

function submit(values: Record<string, string>) {
  return resetPassword(request(), form(values));
}

describe("checkResetToken", () => {
  beforeEach(() => {
    state.queries = [];
    state.current = 0;
    logged = [];
    vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
  });

  it("names a link without a token before reading the database", async () => {
    const link = await checkResetToken(null, NOW);

    expect(link).toEqual({ phase: "invalid", reason: "missing-token" });
    expect(state.current).toBe(0);
  });

  it("names a token with no verification row unknown", async () => {
    state.queries = [[]];

    const link = await checkResetToken("unknown", NOW);

    expect(link).toEqual({ phase: "invalid", reason: "unknown-token" });
    expect(state.current).toBe(1);
  });

  it("names a token expiring at the current instant expired", async () => {
    state.queries = [[{ expiresAt: NOW }]];

    const link = await checkResetToken("expired", NOW);

    expect(link).toEqual({ phase: "invalid", reason: "expired-token" });
  });

  it("names a past token expired", async () => {
    state.queries = [[{ expiresAt: new Date(NOW.getTime() - 60_000) }]];

    const link = await checkResetToken("expired", NOW);

    expect(link).toEqual({ phase: "invalid", reason: "expired-token" });
  });

  it("opens a live link with its expiry", async () => {
    state.queries = [[{ expiresAt: LIVE_EXPIRY }]];

    const link = await checkResetToken("live", NOW);

    expect(link).toEqual({ phase: "link_opened", expiresAt: LIVE_EXPIRY });
  });

  it("keeps the Better Auth reset identifier in one named constant", () => {
    expect(RESET_TOKEN_PREFIX).toBe("reset-password:");
  });

  it("logs the opened and invalid link phases", async () => {
    state.queries = [[{ expiresAt: LIVE_EXPIRY }], []];

    await checkResetToken("live", NOW);
    await checkResetToken("unknown", NOW);

    const entries = phaseLogs();
    expect(entries).toContainEqual(
      expect.objectContaining({
        machine: "password-reset",
        event: "link_opened",
        to: "link_opened",
        outcome: "applied",
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        machine: "password-reset",
        event: "link_invalid",
        to: "invalid",
        outcome: "rejected",
        reason: "unknown-token",
      }),
    );
  });
});

describe("request phase", () => {
  it("names an accepted request requested", () => {
    expect(
      requestPasswordResetPhase({ ok: true, email: "ada@example.com" }),
    ).toEqual({ phase: "requested" });
  });

  it("names no phase for a refused request", () => {
    expect(
      requestPasswordResetPhase({
        error: "Укажите корректный адрес электронной почты.",
        email: "nope",
      }),
    ).toBeNull();
  });
});

describe("reset submit phase", () => {
  const cases: Array<{
    name: string;
    data: Parameters<typeof resetSubmitPhase>[0];
    expected: PasswordResetPhase;
  }> = [
    {
      name: "a finished reset",
      data: { ok: true },
      expected: { phase: "succeeded" },
    },
    {
      name: "a rejected link",
      data: {
        error: "Ссылка для сброса недействительна или истекла.",
        reason: "invalid-link",
      },
      expected: { phase: "invalid", reason: "unknown-token" },
    },
    {
      name: "a validated form that failed validation",
      data: {
        error: "Пароли не совпадают.",
        fieldErrors: { confirmPassword: "Пароли не совпадают." },
      },
      expected: { phase: "submitted" },
    },
    {
      name: "a generic provider failure",
      data: { error: "Сейчас не удалось сбросить пароль. Попробуйте позже." },
      expected: { phase: "submitted" },
    },
  ];

  for (const entry of cases) {
    it("names " + entry.name, () => {
      expect(resetSubmitPhase(entry.data)).toEqual(entry.expected);
    });
  }
});

describe("requestPasswordReset phases", () => {
  beforeEach(() => {
    api.requestPasswordReset.mockReset();
    resetRateLimits();
    logged = [];
    vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
  });

  it("answers a known and an unknown address identically", async () => {
    api.requestPasswordReset.mockResolvedValue(json({ status: true }, 200));

    const known = await requestPasswordReset(
      request(),
      form({ email: "known@example.com" }),
    );
    const unknown = await requestPasswordReset(
      request(),
      form({ email: "unknown@example.com" }),
    );

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.data.ok).toBe(true);
    expect(unknown.data.ok).toBe(true);
    expect(known.data.error).toBeUndefined();
    expect(unknown.data.error).toBeUndefined();
    expect(Object.keys(known.data)).toEqual(["ok", "email"]);
    expect(Object.keys(unknown.data)).toEqual(["ok", "email"]);
  });

  it("does not reveal the address in the response body", async () => {
    api.requestPasswordReset.mockResolvedValue(json({ status: true }, 200));

    const result = await requestPasswordReset(
      request(),
      form({ email: "known@example.com" }),
    );

    expect(result.data).toEqual({ ok: true, email: "known@example.com" });
  });

  it("logs the requested phase for either address", async () => {
    api.requestPasswordReset.mockResolvedValue(json({ status: true }, 200));

    await requestPasswordReset(request(), form({ email: "known@example.com" }));
    await requestPasswordReset(
      request(),
      form({ email: "unknown@example.com" }),
    );

    const requested = phaseLogs().filter(
      (entry) => entry.event === "requested",
    );
    expect(requested).toHaveLength(2);
    for (const entry of requested) {
      expect(entry).toMatchObject({
        machine: "password-reset",
        to: "requested",
        outcome: "applied",
      });
    }
  });
});

describe("resetPassword phases", () => {
  beforeEach(() => {
    api.resetPassword.mockReset();
    resetRateLimits();
    logged = [];
    vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
  });

  it("logs submitted then succeeded for a valid reset", async () => {
    api.resetPassword.mockResolvedValue(json({ status: true }, 200));

    const result = await submit({
      token: "token",
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    expect(result).toEqual({ data: { ok: true }, status: 200 });
    expect(resetSubmitPhase(result.data)).toEqual({ phase: "succeeded" });

    const entries = phaseLogs();
    expect(entries).toContainEqual(
      expect.objectContaining({
        event: "submitted",
        to: "submitted",
        outcome: "applied",
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        event: "succeeded",
        to: "succeeded",
        outcome: "applied",
      }),
    );
  });

  it("marks a rejected token as an invalid link without comparing copy", async () => {
    api.resetPassword.mockResolvedValue(
      json({ message: "Invalid token", code: "INVALID_TOKEN" }, 400),
    );

    const result = await submit({
      token: "token",
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    expect(result.data.reason).toBe("invalid-link");
    expect(resetSubmitPhase(result.data)).toEqual({
      phase: "invalid",
      reason: "unknown-token",
    });
    expect(phaseLogs()).toContainEqual(
      expect.objectContaining({
        event: "link_invalid",
        to: "invalid",
        outcome: "rejected",
        reason: "invalid-link",
      }),
    );
  });

  it("marks a missing token as an invalid link", async () => {
    const result = await submit({
      token: "",
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    expect(result.data.reason).toBe("invalid-link");
    expect(api.resetPassword).not.toHaveBeenCalled();
  });

  it("keeps a mismatched confirmation in the submitted phase", async () => {
    const result = await submit({
      token: "token",
      password: PASSWORD,
      confirmPassword: "different",
    });

    expect(result.data.error).toBe("Пароли не совпадают.");
    expect(result.data.fieldErrors?.confirmPassword).toBe(
      "Пароли не совпадают.",
    );
    expect(result.data.reason).toBeUndefined();
    expect(resetSubmitPhase(result.data)).toEqual({ phase: "submitted" });
    expect(api.resetPassword).not.toHaveBeenCalled();
  });

  it("keeps a provider failure in the submitted phase", async () => {
    api.resetPassword.mockResolvedValue(
      json({ message: "Internal error" }, 500),
    );

    const result = await submit({
      token: "token",
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    expect(result.status).toBe(502);
    expect(result.data.reason).toBeUndefined();
    expect(resetSubmitPhase(result.data)).toEqual({ phase: "submitted" });
    expect(phaseLogs()).toContainEqual(
      expect.objectContaining({
        event: "submitted",
        to: "submitted",
        outcome: "rejected",
        reason: "provider-error",
      }),
    );
  });
});
