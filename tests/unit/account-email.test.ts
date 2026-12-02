import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  changeEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/email-events.server", () => ({
  deliverPasswordChangedEmail: vi.fn<() => Promise<void>>(async () => {}),
}));
vi.mock("../../app/lib/db/db.server", () => ({ db: {} }));

import { runAccountAction } from "../../app/lib/auth/account.server";
import type { Session } from "../../app/lib/auth/auth.server";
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

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function request(): Request {
  return new Request("http://localhost/account", { method: "POST" });
}

function outcomeOf(
  outcome: Awaited<ReturnType<typeof runAccountAction>>,
): Extract<Awaited<ReturnType<typeof runAccountAction>>, { type: "result" }> {
  if (outcome.type !== "result") throw new Error("expected a result");
  return outcome;
}

describe("changing the email address", () => {
  beforeEach(() => {
    api.changeEmail.mockReset();
    resetRateLimits();
  });

  it("rejects an invalid address before calling Better Auth", async () => {
    const outcome = outcomeOf(
      await runAccountAction(
        request(),
        form({ intent: "email", email: "not-an-email" }),
        session,
      ),
    );

    expect(outcome.data.error).toBe(
      "Укажите корректный адрес электронной почты.",
    );
    expect(outcome.status).toBe(400);
    expect(api.changeEmail).not.toHaveBeenCalled();
  });

  it("rejects the address already on the account", async () => {
    const outcome = outcomeOf(
      await runAccountAction(
        request(),
        form({ intent: "email", email: "ADA@example.com" }),
        session,
      ),
    );

    expect(outcome.data.error).toBe("Это уже ваш адрес электронной почты.");
    expect(outcome.status).toBe(400);
    expect(api.changeEmail).not.toHaveBeenCalled();
  });

  it("normalises the new address and points the link at the account page", async () => {
    api.changeEmail.mockResolvedValue(new Response(null, { status: 200 }));

    const outcome = outcomeOf(
      await runAccountAction(
        request(),
        form({ intent: "email", email: "  New@Example.COM  " }),
        session,
      ),
    );

    expect(outcome.data.ok).toBe(
      "Подтвердите смену адреса по ссылке в письме, отправленном на новый адрес.",
    );
    expect(api.changeEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          newEmail: "new@example.com",
          callbackURL: expect.stringMatching(/\/account$/),
        },
      }),
    );
  });

  it("carries Better Auth's Set-Cookie headers on success", async () => {
    const cookie = "starter.session=next; Path=/; HttpOnly";
    api.changeEmail.mockResolvedValue(
      new Response(null, { status: 200, headers: { "set-cookie": cookie } }),
    );

    const outcome = outcomeOf(
      await runAccountAction(
        request(),
        form({ intent: "email", email: "new@example.com" }),
        session,
      ),
    );

    expect(outcome.headers?.getSetCookie()).toEqual([cookie]);
  });

  it("never surfaces an unexpected failure body", async () => {
    api.changeEmail.mockResolvedValue(
      new Response(JSON.stringify({ message: "Verification email failed" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
    );

    const outcome = outcomeOf(
      await runAccountAction(
        request(),
        form({ intent: "email", email: "new@example.com" }),
        session,
      ),
    );

    expect(outcome.status).toBe(500);
    expect(outcome.data.error).toBe("Что-то пошло не так. Попробуйте ещё раз.");
  });

  it("answers a thrown provider failure generically", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    api.changeEmail.mockRejectedValue(
      new Error("Recipient bounce@example.com is not eligible"),
    );

    const outcome = outcomeOf(
      await runAccountAction(
        request(),
        form({ intent: "email", email: "new@example.com" }),
        session,
      ),
    );

    expect(outcome.status).toBe(502);
    expect(outcome.data.error).toBe("Что-то пошло не так. Попробуйте ещё раз.");
    expect(log).toHaveBeenCalledOnce();
  });
});
