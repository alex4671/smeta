import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signInSocial: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import { startYandexSignIn } from "../../app/lib/auth/social-flow.server";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

const PROVIDER_URL =
  "https://oauth.yandex.com/authorize?client_id=client&state=state";

function request(ip = "203.0.113.9"): Request {
  return new Request("http://localhost/auth/yandex", {
    headers: { "x-forwarded-for": ip },
  });
}

function json(
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function targetOf(response: Response): {
  pathname: string;
  oauth: string | null;
} {
  const url = new URL(
    response.headers.get("location") ?? "",
    "http://localhost",
  );
  return { pathname: url.pathname, oauth: url.searchParams.get("oauth") };
}

describe("startYandexSignIn", () => {
  beforeEach(() => {
    api.signInSocial.mockReset();
    resetRateLimits();
  });

  it("redirects to the provider and copies the state cookie", async () => {
    const cookie = "starter.state=abc; Path=/; HttpOnly";
    api.signInSocial.mockResolvedValue(
      json({ url: PROVIDER_URL }, 200, { "set-cookie": cookie }),
    );

    const response = await startYandexSignIn(request());

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(PROVIDER_URL);
    expect(response.headers.getSetCookie()).toEqual([cookie]);
    expect(api.signInSocial).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          provider: "yandex",
          disableRedirect: true,
        }),
      }),
    );
  });

  it("sends a refused start back to the login page", async () => {
    api.signInSocial.mockResolvedValue(
      json({ message: "Provider disabled" }, 500),
    );

    const response = await startYandexSignIn(request());

    expect(targetOf(response)).toEqual({
      pathname: "/login",
      oauth: "unavailable",
    });
  });

  it("treats a thrown provider failure as unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.signInSocial.mockRejectedValue(
      new Error("Recipient is not eligible (hard_bounce)"),
    );

    const response = await startYandexSignIn(request());

    expect(targetOf(response)).toEqual({
      pathname: "/login",
      oauth: "unavailable",
    });
  });

  it("treats a success without a provider URL as unavailable", async () => {
    api.signInSocial.mockResolvedValue(
      new Response("not json", { status: 200 }),
    );

    const response = await startYandexSignIn(request());

    expect(targetOf(response)).toEqual({
      pathname: "/login",
      oauth: "unavailable",
    });
  });

  it("rate-limits repeated starts from one address", async () => {
    api.signInSocial.mockImplementation(async () =>
      json({ url: PROVIDER_URL }),
    );

    for (let attempt = 0; attempt < 30; attempt++) {
      const response = await startYandexSignIn(request());
      expect(response.headers.get("location")).toBe(PROVIDER_URL);
    }

    const blocked = await startYandexSignIn(request());

    expect(targetOf(blocked)).toEqual({
      pathname: "/login",
      oauth: "rate-limited",
    });
    expect(api.signInSocial).toHaveBeenCalledTimes(30);
  });
});
