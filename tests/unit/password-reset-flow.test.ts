import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  requestPasswordReset: vi.fn<(options: unknown) => Promise<Response>>(),
  resetPassword: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import {
  requestPasswordReset,
  resetPassword,
} from "../../app/lib/auth/password-reset.server";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

const PASSWORD = "password123";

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

function submit(values: Record<string, string>) {
  return resetPassword(request(), form(values));
}

describe("requestPasswordReset", () => {
  beforeEach(() => {
    api.requestPasswordReset.mockReset();
    resetRateLimits();
  });

  it("rejects an invalid address without calling Better Auth", async () => {
    const result = await requestPasswordReset(
      request(),
      form({ email: "nope" }),
    );

    expect(result.status).toBe(400);
    expect(result.data.error).toBe(
      "Укажите корректный адрес электронной почты.",
    );
    expect(api.requestPasswordReset).not.toHaveBeenCalled();
  });

  it("returns the same success answer for any address", async () => {
    api.requestPasswordReset.mockResolvedValue(
      new Response(JSON.stringify({ status: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const result = await requestPasswordReset(
      request(),
      form({ email: "ada@example.com" }),
    );

    expect(result).toEqual({
      data: { ok: true, email: "ada@example.com" },
      status: 200,
    });
  });
});

describe("resetPassword validation", () => {
  beforeEach(() => {
    api.resetPassword.mockReset();
    resetRateLimits();
  });

  it("rejects a link without a token", async () => {
    const result = await submit({
      token: "",
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    expect(result.status).toBe(400);
    expect(result.data.error).toContain(
      "Ссылка для сброса недействительна или истекла",
    );
    expect(api.resetPassword).not.toHaveBeenCalled();
  });

  it("applies the password policy before calling Better Auth", async () => {
    const result = await submit({
      token: "token",
      password: "short",
      confirmPassword: "short",
    });

    expect(result.status).toBe(400);
    expect(result.data.fieldErrors?.password).toBe(
      "Используйте не менее 8 символов.",
    );
    expect(api.resetPassword).not.toHaveBeenCalled();
  });

  it("rejects a mismatched confirmation", async () => {
    const result = await submit({
      token: "token",
      password: PASSWORD,
      confirmPassword: "different",
    });

    expect(result.status).toBe(400);
    expect(result.data.fieldErrors?.confirmPassword).toBe(
      "Пароли не совпадают.",
    );
    expect(api.resetPassword).not.toHaveBeenCalled();
  });
});

describe("resetPassword failure mapping", () => {
  beforeEach(() => {
    api.resetPassword.mockReset();
    resetRateLimits();
  });

  it("names the link for an expired token", async () => {
    api.resetPassword.mockResolvedValue(
      json({ message: "Token expired", code: "TOKEN_EXPIRED" }, 400),
    );

    const result = await submit({
      token: "token",
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    expect(result.status).toBe(400);
    expect(result.data.error).toContain(
      "Ссылка для сброса недействительна или истекла",
    );
  });

  it("keeps an unknown 4xx generic", async () => {
    api.resetPassword.mockResolvedValue(
      json({ message: "Password is too weak" }, 400),
    );

    const result = await submit({
      token: "token",
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    expect(result.status).toBe(400);
    expect(result.data.error).toBe(
      "Сейчас не удалось сбросить пароль. Попробуйте позже.",
    );
  });

  it("answers a thrown provider failure as a 502 without its payload", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.resetPassword.mockRejectedValue(
      new Error("Recipient b@example.com is not eligible (hard_bounce)"),
    );

    const result = await submit({
      token: "token",
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    expect(result.status).toBe(502);
    expect(JSON.stringify(result)).not.toContain("hard_bounce");
  });
});
