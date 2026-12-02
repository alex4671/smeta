import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  changePassword: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/email-events.server", () => ({
  deliverPasswordChangedEmail: vi.fn<() => Promise<void>>(),
}));
vi.mock("../../app/lib/db/db.server", () => ({ db: {} }));

import { runAccountAction } from "../../app/lib/auth/account.server";
import type { Session } from "../../app/lib/auth/auth.server";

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

function failure(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 400,
    headers: { "content-type": "application/json" },
  });
}

describe("changing the password", () => {
  beforeEach(() => {
    api.changePassword.mockReset();
  });

  it("blames the current password when that is what failed", async () => {
    api.changePassword.mockResolvedValue(
      failure({ message: "Invalid password", code: "INVALID_PASSWORD" }),
    );

    const outcome = await runAccountAction(
      request(),
      form({
        intent: "password",
        currentPassword: "wrong-one",
        newPassword: "brandnewpass",
        confirmPassword: "brandnewpass",
      }),
      session,
    );

    if (outcome.type !== "result") throw new Error("expected a result");

    expect(outcome.data.error).toBe("Текущий пароль указан неверно.");
  });
});
