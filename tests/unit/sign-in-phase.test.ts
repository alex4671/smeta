import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signInEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import { runSignIn, signIn } from "../../app/lib/auth/credential-flow.server";
import {
  AUTH_RATE_LIMITS,
  consumeRateLimit,
  resetRateLimits,
} from "../../app/lib/auth/rate-limit.server";

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function request(): Request {
  return new Request("http://localhost/login", { method: "POST" });
}

function failure(
  body: string,
  {
    status = 401,
    contentType = "application/json",
  }: { status?: number; contentType?: string } = {},
): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
}

function success(cookies: string[] = []): Response {
  const headers = new Headers();
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 200, headers });
}

function fill(key: string, rule: { limit: number; windowMs: number }) {
  for (let attempt = 0; attempt < rule.limit; attempt += 1) {
    consumeRateLimit(key, rule);
  }
}

const credentials = { email: "ada@example.com", password: "password123" };

describe("sign-in phase", () => {
  beforeEach(() => {
    api.signInEmail.mockReset();
    resetRateLimits();
  });

  it("names a validation failure and keeps the typed address", async () => {
    const run = await runSignIn(
      request(),
      form({ email: "ada@example.com", password: "   " }),
    );

    expect(run.phase).toEqual({
      phase: "validation_error",
      error: "Введите электронную почту и пароль.",
      email: "ada@example.com",
    });
    expect(run.result).toEqual({
      type: "error",
      data: {
        error: "Введите электронную почту и пароль.",
        email: "ada@example.com",
      },
      status: 400,
    });
    expect(api.signInEmail).not.toHaveBeenCalled();
  });

  it("names the address limit before calling Better Auth", async () => {
    fill("sign-in:ip:unknown", AUTH_RATE_LIMITS.signInByIp);

    const run = await runSignIn(request(), form(credentials));

    expect(run.phase).toMatchObject({ phase: "rate_limited" });
    expect(run.result).toMatchObject({ type: "error", status: 429 });
    if (run.result.type !== "error") throw new Error("expected an error");
    expect(run.result.data.error).toMatch(/^Слишком много попыток/);
    expect(api.signInEmail).not.toHaveBeenCalled();
  });

  it("names the address limit when only that bucket is full", async () => {
    fill("sign-in:email:ada@example.com", AUTH_RATE_LIMITS.signInByEmail);

    const run = await runSignIn(request(), form(credentials));

    expect(run.phase).toMatchObject({ phase: "rate_limited" });
    expect(run.result).toMatchObject({ type: "error", status: 429 });
    expect(api.signInEmail).not.toHaveBeenCalled();
  });

  it("names rejected credentials", async () => {
    api.signInEmail.mockResolvedValue(
      failure(JSON.stringify({ message: "Invalid email or password" })),
    );

    const run = await runSignIn(request(), form(credentials));

    expect(run.phase).toEqual({
      phase: "auth_error",
      error: "Неверный адрес электронной почты или пароль",
      email: "ada@example.com",
    });
    expect(run.result).toEqual({
      type: "error",
      data: {
        error: "Неверный адрес электронной почты или пароль",
        email: "ada@example.com",
      },
      status: 401,
    });
  });

  it("names an unconfirmed address and keeps the resend hint", async () => {
    api.signInEmail.mockResolvedValue(
      failure(
        JSON.stringify({
          message: "Электронная почта не подтверждена",
          code: "EMAIL_NOT_VERIFIED",
        }),
        { status: 403 },
      ),
    );

    const run = await runSignIn(request(), form(credentials));

    expect(run.phase).toEqual({
      phase: "unverified",
      error: "Электронная почта не подтверждена",
      email: "ada@example.com",
    });
    expect(run.result).toEqual({
      type: "error",
      data: {
        error: "Электронная почта не подтверждена",
        email: "ada@example.com",
        needsVerification: true,
      },
      status: 403,
    });
  });

  it("names an unexpected provider failure without leaking its body", async () => {
    api.signInEmail.mockResolvedValue(
      failure("<html>oops</html>", {
        status: 500,
        contentType: "text/html",
      }),
    );

    const run = await runSignIn(request(), form(credentials));

    expect(run.phase).toEqual({
      phase: "auth_error",
      error: "Не удалось войти. Попробуйте ещё раз.",
      email: "ada@example.com",
    });
    expect(run.result).toEqual({
      type: "error",
      data: {
        error: "Не удалось войти. Попробуйте ещё раз.",
        email: "ada@example.com",
      },
      status: 500,
    });
  });

  it("names success and carries the cookie-bearing redirect", async () => {
    const cookies = ["session=a; Path=/; HttpOnly"];
    api.signInEmail.mockResolvedValue(success(cookies));

    const run = await runSignIn(request(), form(credentials));

    expect(run.phase).toEqual({ phase: "success" });
    if (run.result.type !== "redirect") throw new Error("expected a redirect");

    expect(run.result.response.headers.getSetCookie()).toEqual(cookies);
    expect(
      new URL(run.result.response.headers.get("location") ?? "", "http://x")
        .pathname,
    ).toBe("/dashboard");
  });

  it("keeps signIn as an adapter over the phase run", async () => {
    api.signInEmail.mockResolvedValue(
      failure(JSON.stringify({ message: "Invalid email or password" })),
    );
    const run = await runSignIn(request(), form(credentials));

    resetRateLimits();
    api.signInEmail.mockResolvedValue(
      failure(JSON.stringify({ message: "Invalid email or password" })),
    );
    const legacy = await signIn(request(), form(credentials));

    expect(legacy).toEqual(run.result);
  });
});
