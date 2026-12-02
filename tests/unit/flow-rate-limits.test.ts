import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signInEmail: vi.fn<(options: unknown) => Promise<Response>>(),
  signUpEmail: vi.fn<(options: unknown) => Promise<Response>>(),
  changePassword: vi.fn<(options: unknown) => Promise<Response>>(),
  requestPasswordReset: vi.fn<(options: unknown) => Promise<Response>>(),
  resetPassword: vi.fn<(options: unknown) => Promise<Response>>(),
  sendVerificationEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/email-events.server", () => ({
  sendWelcomeEmail: vi.fn<() => Promise<void>>(async () => {}),
  deliverPasswordChangedEmail: vi.fn<() => Promise<void>>(async () => {}),
}));
vi.mock("../../app/lib/db/db.server", () => ({ db: {} }));

import { runAccountAction } from "../../app/lib/auth/account.server";
import type { Session } from "../../app/lib/auth/auth.server";
import { signIn, signUp } from "../../app/lib/auth/credential-flow.server";
import { resendVerification } from "../../app/lib/auth/email-verification.server";
import {
  requestPasswordReset,
  resetPassword,
} from "../../app/lib/auth/password-reset.server";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

const PASSWORD = "password123";

function request(path = "/login", ip = "203.0.113.9"): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "x-forwarded-for": ip },
  });
}

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function failure(): Response {
  return new Response(
    JSON.stringify({ message: "Invalid email or password" }),
    { status: 401, headers: { "content-type": "application/json" } },
  );
}

function ok(body: unknown = { status: true }): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const session = {
  user: { id: "u1", email: "ada@example.com", name: "Ada" },
  session: { token: "session-token" },
} as unknown as Session;

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  resetRateLimits();
});

describe("credential flow rate limits", () => {
  it("blocks sign-in from one address after 30 attempts", async () => {
    api.signInEmail.mockImplementation(async () => failure());

    for (let attempt = 0; attempt < 30; attempt++) {
      const result = await signIn(
        request(),
        form({ email: `user${attempt}@example.com`, password: PASSWORD }),
      );
      expect(result).toMatchObject({ type: "error", status: 401 });
    }

    const blocked = await signIn(
      request(),
      form({ email: "last@example.com", password: PASSWORD }),
    );

    expect(blocked).toMatchObject({ type: "error", status: 429 });
  });

  it("blocks sign-in for one address after 10 attempts", async () => {
    api.signInEmail.mockImplementation(async () => failure());

    for (let attempt = 0; attempt < 10; attempt++) {
      await signIn(
        request("/login", `198.51.100.${attempt + 1}`),
        form({ email: "same@example.com", password: PASSWORD }),
      );
    }

    const blocked = await signIn(
      request("/login", "198.51.100.200"),
      form({ email: "same@example.com", password: PASSWORD }),
    );

    expect(blocked).toMatchObject({ type: "error", status: 429 });
  });

  it("blocks sign-up from one address after 50 attempts", async () => {
    api.signUpEmail.mockImplementation(async () =>
      ok({
        token: "session-token",
        user: { id: "u1", name: "Ada", email: "a@example.com" },
      }),
    );

    for (let attempt = 0; attempt < 50; attempt++) {
      await signUp(
        request("/signup"),
        form({
          name: "Ada",
          email: `signup${attempt}@example.com`,
          password: PASSWORD,
        }),
      );
    }

    const blocked = await signUp(
      request("/signup"),
      form({ name: "Ada", email: "last@example.com", password: PASSWORD }),
    );

    expect(blocked).toMatchObject({ type: "error", status: 429 });
  });
});

describe("recovery flow rate limits", () => {
  it("blocks reset requests from one address after 10 attempts", async () => {
    api.requestPasswordReset.mockImplementation(async () => ok());

    for (let attempt = 0; attempt < 10; attempt++) {
      await requestPasswordReset(
        request("/forgot-password"),
        form({ email: `reset${attempt}@example.com` }),
      );
    }

    const blocked = await requestPasswordReset(
      request("/forgot-password"),
      form({ email: "last@example.com" }),
    );

    expect(blocked.status).toBe(429);
  });

  it("blocks repeated reset requests for one address after 3 attempts", async () => {
    api.requestPasswordReset.mockImplementation(async () => ok());

    for (let attempt = 0; attempt < 3; attempt++) {
      await requestPasswordReset(
        request("/forgot-password", `198.51.100.${attempt + 1}`),
        form({ email: "same@example.com" }),
      );
    }

    const blocked = await requestPasswordReset(
      request("/forgot-password", "198.51.100.200"),
      form({ email: "same@example.com" }),
    );

    expect(blocked.status).toBe(429);
  });

  it("blocks reset submissions from one address after 10 attempts", async () => {
    api.resetPassword.mockImplementation(async () => ok());

    for (let attempt = 0; attempt < 10; attempt++) {
      const result = await resetPassword(
        request("/reset-password"),
        form({
          token: `token-${attempt}`,
          password: PASSWORD,
          confirmPassword: PASSWORD,
        }),
      );
      expect(result.status).toBe(200);
    }

    const blocked = await resetPassword(
      request("/reset-password"),
      form({ token: "last", password: PASSWORD, confirmPassword: PASSWORD }),
    );

    expect(blocked.status).toBe(429);
  });
});

describe("verification resend rate limits", () => {
  it("blocks one address after 10 resend attempts", async () => {
    api.sendVerificationEmail.mockImplementation(async () => ok());

    for (let attempt = 0; attempt < 10; attempt++) {
      const result = await resendVerification(
        request("/login"),
        form({ email: `resend${attempt}@example.com` }),
      );
      expect(result.status).toBe(200);
    }

    const blocked = await resendVerification(
      request("/login"),
      form({ email: "last@example.com" }),
    );

    expect(blocked.status).toBe(429);
  });

  it("blocks repeated resends for one address after 3 attempts", async () => {
    api.sendVerificationEmail.mockImplementation(async () => ok());

    for (let attempt = 0; attempt < 3; attempt++) {
      await resendVerification(
        request("/login", `198.51.100.${attempt + 1}`),
        form({ email: "same@example.com" }),
      );
    }

    const blocked = await resendVerification(
      request("/login", "198.51.100.200"),
      form({ email: "same@example.com" }),
    );

    expect(blocked.status).toBe(429);
  });
});

describe("account action rate limits", () => {
  it("blocks an eleventh password change for one account", async () => {
    api.changePassword.mockImplementation(
      async () => new Response(null, { status: 200 }),
    );

    for (let attempt = 0; attempt < 10; attempt++) {
      const outcome = await runAccountAction(
        request("/account"),
        form({
          intent: "password",
          currentPassword: PASSWORD,
          newPassword: "brandnewpass",
          confirmPassword: "brandnewpass",
        }),
        session,
      );
      expect(outcome).toMatchObject({ type: "result", status: 200 });
    }

    const blocked = await runAccountAction(
      request("/account"),
      form({
        intent: "password",
        currentPassword: PASSWORD,
        newPassword: "brandnewpass",
        confirmPassword: "brandnewpass",
      }),
      session,
    );

    expect(blocked).toMatchObject({ type: "result", status: 429 });
  });
});
