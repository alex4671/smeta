import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signUpEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

const mail = vi.hoisted(() => ({
  sendWelcomeEmail: vi.fn<(user: unknown) => Promise<void>>(async () => {}),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/email-events.server", () => mail);

import { signUp } from "../../app/lib/auth/credential-flow.server";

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

function credentials(email = "ada@example.com") {
  return { name: "Ada", email, password: "password123" };
}

describe("sign-up welcome and failure states", () => {
  beforeEach(() => {
    api.signUpEmail.mockReset();
    mail.sendWelcomeEmail.mockClear();
  });

  it("welcomes an account that can sign in immediately", async () => {
    const user = { id: "u1", name: "Ada", email: "ada@example.com" };
    api.signUpEmail.mockResolvedValue(json({ token: "session-token", user }));

    const result = await signUp(request(), form(credentials()));

    expect(result.type).toBe("redirect");
    expect(mail.sendWelcomeEmail).toHaveBeenCalledWith(user);
  });

  it("does not welcome an account that still has to confirm its address", async () => {
    api.signUpEmail.mockResolvedValue(
      json({
        token: null,
        user: { id: "u1", name: "Ada", email: "ada@example.com" },
      }),
    );

    await signUp(request(), form(credentials()));

    expect(mail.sendWelcomeEmail).not.toHaveBeenCalled();
  });

  it("treats a body it cannot read as an immediate account", async () => {
    api.signUpEmail.mockResolvedValue(new Response("oops", { status: 200 }));

    const result = await signUp(request(), form(credentials()));

    expect(result.type).toBe("redirect");
    expect(mail.sendWelcomeEmail).not.toHaveBeenCalled();
  });

  it("keeps a non-duplicate 422 as a generic account failure", async () => {
    api.signUpEmail.mockResolvedValue(
      json({ message: "Sign-up is disabled" }, 422),
    );

    const result = await signUp(request(), form(credentials()));

    if (result.type !== "error" || result.data.kind !== "auth-error") {
      throw new Error("expected an auth error");
    }

    expect(result.data.error).toBe("Sign-up is disabled");
  });
});
