import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  resetPassword: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import { resetPassword } from "../../app/lib/auth/password-reset.server";

function form(): FormData {
  const formData = new FormData();
  formData.set("token", "a-token");
  formData.set("password", "password123");
  formData.set("confirmPassword", "password123");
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

describe("resetPassword failure mapping", () => {
  beforeEach(() => {
    api.resetPassword.mockReset();
  });

  it("reports an actually invalid token as an invalid link", async () => {
    api.resetPassword.mockResolvedValue(
      json({ message: "Invalid token", code: "INVALID_TOKEN" }, 400),
    );

    const result = await resetPassword(request(), form());

    expect(result.data.error).toContain(
      "Ссылка для сброса недействительна или истекла",
    );
  });

  it("keeps an unexpected server failure generic", async () => {
    api.resetPassword.mockResolvedValue(
      json({ message: "Internal error" }, 500),
    );

    const result = await resetPassword(request(), form());

    expect(result.status).toBe(502);
    expect(result.data.error).toContain("не удалось сбросить пароль");
    expect(result.data.error).not.toContain("reset link");
  });
});
