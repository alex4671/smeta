import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  sendVerificationEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import {
  resendVerification,
  runResendVerification,
} from "../../app/lib/auth/email-verification.server";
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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fill(key: string, rule: { limit: number; windowMs: number }) {
  for (let attempt = 0; attempt < rule.limit; attempt += 1) {
    consumeRateLimit(key, rule);
  }
}

describe("resend verification phase", () => {
  beforeEach(() => {
    api.sendVerificationEmail.mockReset();
    resetRateLimits();
  });

  it("names an address it will not send to", async () => {
    const run = await runResendVerification(request(), form({ email: "nope" }));

    expect(run.phase).toEqual({
      phase: "invalid_email",
      error: "Укажите корректный адрес электронной почты.",
    });
    expect(run.result).toEqual({
      data: {
        error: "Укажите корректный адрес электронной почты.",
        email: "nope",
      },
      status: 400,
    });
    expect(api.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it("names the address limit before calling Better Auth", async () => {
    fill(
      "resend-verification:ip:unknown",
      AUTH_RATE_LIMITS.resendVerificationByIp,
    );

    const run = await runResendVerification(
      request(),
      form({ email: "a@example.com" }),
    );

    expect(run.phase).toMatchObject({ phase: "rate_limited" });
    if (run.phase.phase !== "rate_limited") throw new Error("expected limited");
    expect(run.phase.error).toMatch(/^Слишком много попыток/);
    expect(run.result).toMatchObject({ status: 429 });
    expect(api.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it("names the per-address limit when only that bucket is full", async () => {
    fill(
      "resend-verification:email:a@example.com",
      AUTH_RATE_LIMITS.resendVerificationByEmail,
    );

    const run = await runResendVerification(
      request(),
      form({ email: "a@example.com" }),
    );

    expect(run.phase).toMatchObject({ phase: "rate_limited" });
    expect(run.result).toMatchObject({ status: 429 });
    expect(api.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it("names a failed delivery without leaking the provider body", async () => {
    api.sendVerificationEmail.mockResolvedValue(
      json({ message: "smtp down" }, 500),
    );

    const run = await runResendVerification(
      request(),
      form({ email: "a@example.com" }),
    );

    expect(run.phase).toEqual({
      phase: "delivery_failed",
      error:
        "Сейчас не удалось отправить письмо для подтверждения. Попробуйте позже.",
    });
    expect(run.result).toEqual({
      data: {
        error:
          "Сейчас не удалось отправить письмо для подтверждения. Попробуйте позже.",
        email: "a@example.com",
      },
      status: 502,
    });
  });

  it("names a sent link with the enumeration-safe answer", async () => {
    api.sendVerificationEmail.mockResolvedValue(json({ status: true }));

    const run = await runResendVerification(
      request(),
      form({ email: "a@example.com" }),
    );

    expect(run.phase).toEqual({ phase: "sent" });
    expect(run.result).toEqual({
      data: { ok: true, email: "a@example.com" },
      status: 200,
    });
  });

  it("keeps resendVerification as an adapter over the phase run", async () => {
    api.sendVerificationEmail.mockResolvedValue(json({ status: true }));

    const run = await runResendVerification(
      request(),
      form({ email: "a@example.com" }),
    );
    resetRateLimits();
    api.sendVerificationEmail.mockResolvedValue(json({ status: true }));
    const legacy = await resendVerification(
      request(),
      form({ email: "a@example.com" }),
    );

    expect(legacy).toEqual(run.result);
  });
});
