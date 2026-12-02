import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signInEmail: vi.fn<(options: unknown) => Promise<Response>>(),
  signUpEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import { signIn, signUp } from "../../app/lib/auth/credential-flow.server";

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function request(): Request {
  return new Request("http://localhost/login", { method: "POST" });
}

function failure(
  body: string,
  {
    status = 401,
    contentType = "application/json",
  }: { status?: number; contentType?: string } = {},
): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
}

function success(cookies: string[]): Response {
  const headers = new Headers();
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 200, headers });
}

function redirectTarget(response: Response): string {
  const location = response.headers.get("location") ?? "";
  return new URL(location, "http://localhost").pathname;
}

describe("signIn", () => {
  beforeEach(() => {
    api.signInEmail.mockReset();
  });

  it("rejects an empty field before calling Better Auth", async () => {
    const result = await signIn(
      request(),
      form({ email: "ada@example.com", password: "  " }),
    );

    expect(result).toEqual({
      type: "error",
      data: {
        error: "Введите электронную почту и пароль.",
        email: "ada@example.com",
      },
      status: 400,
    });
    expect(api.signInEmail).not.toHaveBeenCalled();
  });

  it("returns Better Auth's message and status on failure", async () => {
    api.signInEmail.mockResolvedValue(
      failure(JSON.stringify({ message: "Invalid email or password" })),
    );

    const result = await signIn(
      request(),
      form({ email: "ada@example.com", password: "wrong" }),
    );

    expect(result).toEqual({
      type: "error",
      data: {
        error: "Неверный адрес электронной почты или пароль",
        email: "ada@example.com",
      },
      status: 401,
    });
  });

  it("falls back when the failure body carries no message", async () => {
    api.signInEmail.mockResolvedValue(
      failure("<html>oops</html>", {
        status: 500,
        contentType: "text/html",
      }),
    );

    const result = await signIn(
      request(),
      form({ email: "ada@example.com", password: "wrong" }),
    );

    expect(result).toMatchObject({
      type: "error",
      data: { error: "Не удалось войти. Попробуйте ещё раз." },
      status: 500,
    });
  });

  it("redirects with every Set-Cookie header intact", async () => {
    const cookies = [
      "session=a; Path=/; HttpOnly",
      "prefs=b; Path=/; Expires=Wed, 21 Oct 2030 07:28:00 GMT",
    ];
    api.signInEmail.mockResolvedValue(success(cookies));

    const result = await signIn(
      request(),
      form({ email: " ada@example.com ", password: "password123" }),
    );

    expect(result.type).toBe("redirect");
    if (result.type !== "redirect") throw new Error("expected a redirect");

    expect(redirectTarget(result.response)).toBe("/dashboard");
    expect(result.response.headers.getSetCookie()).toEqual(cookies);
    expect(api.signInEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { email: "ada@example.com", password: "password123" },
        asResponse: true,
      }),
    );
  });
});

describe("signUp", () => {
  beforeEach(() => {
    api.signUpEmail.mockReset();
  });

  it("returns per-field errors and keeps the typed values", async () => {
    const result = await signUp(
      request(),
      form({ name: "Ada", email: "not-an-email", password: "short" }),
    );

    expect(result).toEqual({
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

  it("accepts a password at the minimum length", async () => {
    api.signUpEmail.mockResolvedValue(success([]));

    const result = await signUp(
      request(),
      form({ email: "ada@example.com", password: "12345678" }),
    );

    expect(result.type).toBe("redirect");
    expect(api.signUpEmail).toHaveBeenCalledOnce();
  });

  it("keeps the longest allowed password", async () => {
    api.signUpEmail.mockResolvedValue(success([]));

    const result = await signUp(
      request(),
      form({ email: "ada@example.com", password: "1".repeat(129) }),
    );

    expect(result).toMatchObject({
      type: "error",
      data: {
        kind: "field-errors",
        fieldErrors: { password: "Используйте не более 128 символов." },
      },
    });
    expect(api.signUpEmail).not.toHaveBeenCalled();
  });

  it("stores a blank name instead of inventing Anonymous", async () => {
    api.signUpEmail.mockResolvedValue(success([]));

    await signUp(
      request(),
      form({ name: "   ", email: "ada@example.com", password: "password123" }),
    );

    expect(api.signUpEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          name: "",
          email: "ada@example.com",
          password: "password123",
        },
      }),
    );
  });

  it("returns an account failure with the form values", async () => {
    api.signUpEmail.mockResolvedValue(
      failure(JSON.stringify({ message: "User already exists" }), {
        status: 422,
      }),
    );

    const result = await signUp(
      request(),
      form({ name: "Ada", email: "ada@example.com", password: "password123" }),
    );

    expect(result).toEqual({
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

  it("redirects with every Set-Cookie header intact", async () => {
    const cookies = ["session=a; Path=/; HttpOnly", "state=b; Path=/"];
    api.signUpEmail.mockResolvedValue(success(cookies));

    const result = await signUp(
      request(),
      form({ email: "ada@example.com", password: "password123" }),
    );

    expect(result.type).toBe("redirect");
    if (result.type !== "redirect") throw new Error("expected a redirect");

    expect(redirectTarget(result.response)).toBe("/dashboard");
    expect(result.response.headers.getSetCookie()).toEqual(cookies);
  });

  it("never submits an address without @ to Better Auth", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ maxLength: 40 }).filter((value) => !value.includes("@")),
        async (email) => {
          api.signUpEmail.mockClear();

          const result = await signUp(
            request(),
            form({ email, password: "password123" }),
          );

          expect(result.type).toBe("error");
          expect(api.signUpEmail).not.toHaveBeenCalled();
        },
      ),
    );
  });
});
