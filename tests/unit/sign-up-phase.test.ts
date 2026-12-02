import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signUpEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

const mail = vi.hoisted(() => ({
  sendWelcomeEmail: vi.fn<(user: unknown) => Promise<void>>(async () => {}),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/email-events.server", () => mail);

import { runSignUp, signUp } from "../../app/lib/auth/credential-flow.server";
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
  return new Request("http://localhost/signup", { method: "POST" });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function redirectTarget(response: Response): string {
  const location = response.headers.get("location") ?? "";
  return new URL(location, "http://localhost").pathname;
}

const credentials = {
  name: "Ada",
  email: "ada@example.com",
  password: "password123",
};

const user = { id: "u1", name: "Ada", email: "ada@example.com" };

describe("sign-up phase", () => {
  beforeEach(() => {
    api.signUpEmail.mockReset();
    mail.sendWelcomeEmail.mockClear();
    resetRateLimits();
  });

  it("names per-field errors before calling Better Auth", async () => {
    const run = await runSignUp(
      request(),
      form({ name: "Ada", email: "not-an-email", password: "short" }),
    );

    expect(run.phase).toEqual({
      phase: "field_errors",
      fieldErrors: {
        email: "Укажите корректный адрес электронной почты.",
        password: "Используйте не менее 8 символов.",
      },
      name: "Ada",
      email: "not-an-email",
    });
    expect(run.result).toEqual({
      type: "error",
      data: {
        kind: "field-errors",
        fieldErrors: {
          email: "Укажите корректный адрес электронной почты.",
          password: "Используйте не менее 8 символов.",
        },
        name: "Ada",
        email: "not-an-email",
      },
      status: 400,
    });
    expect(api.signUpEmail).not.toHaveBeenCalled();
  });

  it("names an address that already has an account", async () => {
    api.signUpEmail.mockResolvedValue(
      json({ message: "User already exists" }, 422),
    );

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toEqual({
      phase: "account_exists",
      error: "Пользователь уже существует",
      name: "Ada",
      email: "ada@example.com",
    });
    expect(run.result).toEqual({
      type: "error",
      data: {
        kind: "account-exists",
        error: "Пользователь уже существует",
        name: "Ada",
        email: "ada@example.com",
      },
      status: 422,
    });
  });

  it("names any other Better Auth refusal as an auth error", async () => {
    api.signUpEmail.mockResolvedValue(
      json({ message: "Sign-up is disabled" }, 422),
    );

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toEqual({
      phase: "auth_error",
      error: "Sign-up is disabled",
      name: "Ada",
      email: "ada@example.com",
    });
    expect(run.result).toMatchObject({
      type: "error",
      data: { kind: "auth-error", error: "Sign-up is disabled" },
      status: 422,
    });
  });

  it("names the address rate limit as an auth error", async () => {
    for (
      let attempt = 0;
      attempt < AUTH_RATE_LIMITS.signUpByIp.limit;
      attempt += 1
    ) {
      consumeRateLimit("sign-up:ip:unknown", AUTH_RATE_LIMITS.signUpByIp);
    }

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toMatchObject({
      phase: "auth_error",
      email: "ada@example.com",
    });
    expect(run.result).toMatchObject({ type: "error", status: 429 });
    if (run.phase.phase !== "auth_error") throw new Error("expected an error");
    expect(run.phase.error).toMatch(/^Слишком много попыток/);
    expect(api.signUpEmail).not.toHaveBeenCalled();
  });

  it("names an immediately usable account and welcomes it once", async () => {
    api.signUpEmail.mockResolvedValue(json({ token: "session-token", user }));

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toEqual({ phase: "active" });
    if (run.result.type !== "redirect") throw new Error("expected a redirect");
    expect(redirectTarget(run.result.response)).toBe("/dashboard");
    expect(mail.sendWelcomeEmail).toHaveBeenCalledOnce();
    expect(mail.sendWelcomeEmail).toHaveBeenCalledWith(user);
  });

  it("names an account that still has to confirm its address", async () => {
    api.signUpEmail.mockResolvedValue(json({ token: null, user }));

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toEqual({ phase: "verification_required" });
    if (run.result.type !== "redirect") throw new Error("expected a redirect");
    expect(redirectTarget(run.result.response)).toBe("/login");
    expect(run.result.response.headers.get("location")).toContain("verify=1");
    expect(mail.sendWelcomeEmail).not.toHaveBeenCalled();
  });

  it("keeps a duplicate under required verification in verification required", async () => {
    // With requireEmailVerification on, Better Auth answers a duplicate with
    // the generic {token:null} success shape (C9).
    api.signUpEmail.mockResolvedValue(
      json({ token: null, user: { ...user, id: "u2" } }),
    );

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toEqual({ phase: "verification_required" });
    expect(mail.sendWelcomeEmail).not.toHaveBeenCalled();
  });

  it("keeps a body it cannot read as an immediately usable account", async () => {
    api.signUpEmail.mockResolvedValue(new Response("oops", { status: 200 }));

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toEqual({ phase: "active" });
    if (run.result.type !== "redirect") throw new Error("expected a redirect");
    expect(redirectTarget(run.result.response)).toBe("/dashboard");
    expect(mail.sendWelcomeEmail).not.toHaveBeenCalled();
  });

  it("fails closed when a parsed body carries no usable token", async () => {
    api.signUpEmail.mockResolvedValue(json({ user }));

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toEqual({
      phase: "auth_error",
      error: "Не удалось создать аккаунт. Попробуйте ещё раз.",
      name: "Ada",
      email: "ada@example.com",
    });
    expect(run.result).toEqual({
      type: "error",
      data: {
        kind: "auth-error",
        error: "Не удалось создать аккаунт. Попробуйте ещё раз.",
        name: "Ada",
        email: "ada@example.com",
      },
      status: 500,
    });
    expect(mail.sendWelcomeEmail).not.toHaveBeenCalled();
  });

  it("fails closed when a parsed token is neither a string nor null", async () => {
    api.signUpEmail.mockResolvedValue(json({ token: 42, user }));

    const run = await runSignUp(request(), form(credentials));

    expect(run.phase).toMatchObject({ phase: "auth_error" });
    expect(run.result).toMatchObject({ type: "error", status: 500 });
  });

  it("keeps signUp as an adapter over the phase run", async () => {
    api.signUpEmail.mockResolvedValue(json({ token: "session-token", user }));
    const run = await runSignUp(request(), form(credentials));

    resetRateLimits();
    api.signUpEmail.mockResolvedValue(json({ token: "session-token", user }));
    const legacy = await signUp(request(), form(credentials));

    expect(legacy.type).toBe(run.result.type);
    if (legacy.type !== "redirect" || run.result.type !== "redirect") {
      throw new Error("expected redirects");
    }
    expect(redirectTarget(legacy.response)).toBe(
      redirectTarget(run.result.response),
    );
  });
});
