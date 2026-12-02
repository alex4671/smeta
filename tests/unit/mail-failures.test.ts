import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  sendVerificationEmail: vi.fn<(options: unknown) => Promise<Response>>(),
  requestPasswordReset: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import { resendVerification } from "../../app/lib/auth/email-verification.server";
import { requestPasswordReset } from "../../app/lib/auth/password-reset.server";

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function request(): Request {
  return new Request("http://localhost/login", { method: "POST" });
}

/**
 * Both flows ask Better Auth to send mail. A provider rejection escapes the
 * send callback as a thrown error carrying the provider payload; the visitor
 * must get the ordinary "try again later" answer, never a 500 page and never
 * the payload.
 */
describe("mail provider failures", () => {
  beforeEach(() => {
    api.sendVerificationEmail.mockReset();
    api.requestPasswordReset.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("answers a failed resend generically", async () => {
    api.sendVerificationEmail.mockRejectedValue(
      new Error("Recipient b@example.com is not eligible (hard_bounce)"),
    );

    const result = await resendVerification(
      request(),
      form({ email: "b@example.com" }),
    );

    expect(result.status).toBe(502);
    expect(result.data.error).toBe(
      "Сейчас не удалось отправить письмо для подтверждения. Попробуйте позже.",
    );
    expect(JSON.stringify(result)).not.toContain("hard_bounce");
  });

  it("answers a failed reset request generically", async () => {
    api.requestPasswordReset.mockRejectedValue(
      new Error("Recipient b@example.com is not eligible (hard_bounce)"),
    );

    const result = await requestPasswordReset(
      request(),
      form({ email: "b@example.com" }),
    );

    expect(result.status).toBe(502);
    expect(result.data.error).toBe(
      "Сейчас не удалось отправить письмо для сброса. Попробуйте позже.",
    );
    expect(JSON.stringify(result)).not.toContain("hard_bounce");
  });
});
