import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signInEmail: vi.fn<(options: unknown) => Promise<Response>>(),
  signUpEmail: vi.fn<(options: unknown) => Promise<Response>>(),
  sendVerificationEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import { signIn, signUp } from "../../app/lib/auth/credential-flow.server";
import { resendVerification } from "../../app/lib/auth/email-verification.server";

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

function redirectTarget(response: Response): string {
  const location = response.headers.get("location");
  if (!location) throw new Error("redirect has no location");
  return new URL(location, "http://localhost").pathname.toString();
}

describe("signUp with verification required", () => {
  beforeEach(() => {
    api.signUpEmail.mockReset();
  });

  it("sends the visitor to the sign-in page when no session is created", async () => {
    api.signUpEmail.mockResolvedValue(
      json({ token: null, user: { id: "u1", email: "a@example.com" } }),
    );

    const result = await signUp(
      request(),
      form({
        name: "Ada",
        email: "a@example.com",
        password: "password123",
      }),
    );

    if (result.type !== "redirect") throw new Error("expected a redirect");

    expect(result.response.status).toBe(302);
    expect(redirectTarget(result.response)).toBe("/login");
    expect(result.response.headers.get("location")).toContain("verify=1");
  });

  it("still goes straight to the dashboard when a session is created", async () => {
    api.signUpEmail.mockResolvedValue(
      json({ token: "session-token", user: { id: "u1" } }),
    );

    const result = await signUp(
      request(),
      form({
        name: "Ada",
        email: "a@example.com",
        password: "password123",
      }),
    );

    if (result.type !== "redirect") throw new Error("expected a redirect");

    expect(redirectTarget(result.response)).toBe("/dashboard");
  });
});

describe("signIn against an unconfirmed account", () => {
  beforeEach(() => {
    api.signInEmail.mockReset();
  });

  it("marks the result so the route can offer a resend", async () => {
    api.signInEmail.mockResolvedValue(
      json(
        { message: "Почта не подтверждена", code: "EMAIL_NOT_VERIFIED" },
        403,
      ),
    );

    const result = await signIn(
      request(),
      form({ email: "a@example.com", password: "password123" }),
    );

    if (result.type !== "error") throw new Error("expected an error");

    expect(result.data.needsVerification).toBe(true);
    expect(result.status).toBe(403);
  });
});

describe("resendVerification", () => {
  beforeEach(() => {
    api.sendVerificationEmail.mockReset();
  });

  it("answers generically after asking Better Auth to send", async () => {
    api.sendVerificationEmail.mockResolvedValue(json({ status: true }));

    const result = await resendVerification(
      request(),
      form({ email: "a@example.com" }),
    );

    expect(result.status).toBe(200);
    expect(result.data.ok).toBe(true);
    expect(api.sendVerificationEmail).toHaveBeenCalledOnce();
  });

  it("rejects an invalid address without calling Better Auth", async () => {
    const result = await resendVerification(request(), form({ email: "nope" }));

    expect(result.status).toBe(400);
    expect(api.sendVerificationEmail).not.toHaveBeenCalled();
  });
});
