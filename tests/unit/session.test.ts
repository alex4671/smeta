import { RouterContextProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getSession: vi.fn<(options: unknown) => Promise<unknown>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import {
  optionalSession,
  refreshSession,
  requireGuest,
  requiredAuth,
  requireSession,
  requireUser,
} from "../../app/lib/auth/session.server";

const SESSION = {
  session: {
    id: "session-1",
    token: "token",
    userId: "user-1",
    expiresAt: new Date("2030-01-01"),
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    ipAddress: null,
    userAgent: null,
  },
  user: {
    id: "user-1",
    name: "Ada Lovelace",
    email: "ada@example.com",
    emailVerified: true,
    image: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  },
};

function request(path = "/dashboard"): Request {
  return new Request(`http://localhost${path}`, {
    headers: { cookie: "session=token" },
  });
}

async function redirectFromAsync(run: () => unknown): Promise<Response> {
  try {
    await run();
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }

  throw new Error("expected a redirect Response");
}

function locationOf(response: Response): string {
  const location = response.headers.get("location") ?? "";
  return new URL(location, "http://localhost").pathname;
}

function middlewareArgs(req: Request, context: RouterContextProvider) {
  return { request: req, context, params: {} } as unknown as Parameters<
    typeof requiredAuth
  >[0];
}

describe("requiredAuth", () => {
  beforeEach(() => {
    api.getSession.mockReset();
  });

  it("redirects signed-out visitors to login without continuing", async () => {
    api.getSession.mockResolvedValue(null);
    const next = vi.fn<() => Promise<Response>>(
      async () => new Response("next"),
    );

    const response = await redirectFromAsync(() =>
      requiredAuth(
        middlewareArgs(request(), new RouterContextProvider()),
        next,
      ),
    );

    expect(locationOf(response)).toBe("/login");
    expect(next).not.toHaveBeenCalled();
  });

  it("puts the session in the request context and continues", async () => {
    api.getSession.mockResolvedValue(SESSION);
    const context = new RouterContextProvider();
    const next = vi.fn<() => Promise<Response>>(
      async () => new Response("next"),
    );

    const response = await requiredAuth(
      middlewareArgs(request(), context),
      next,
    );

    expect(response).toBeInstanceOf(Response);
    expect(await (response as Response).text()).toBe("next");
    expect(next).toHaveBeenCalledOnce();
    expect(requireUser(context)).toEqual(SESSION.user);
  });
});

describe("requireUser", () => {
  it("fails loudly when the middleware never ran", () => {
    expect(() => requireUser(new RouterContextProvider())).toThrow(
      "requireUser requires the _app auth middleware to run first",
    );
  });
});

describe("requireSession", () => {
  it("fails loudly when the middleware never ran", () => {
    expect(() => requireSession(new RouterContextProvider())).toThrow(
      "requireSession requires the _app auth middleware to run first",
    );
  });
});

describe("refreshSession", () => {
  beforeEach(() => {
    api.getSession.mockReset();
  });

  it("hands the loaders the session read after a mutation", async () => {
    api.getSession.mockResolvedValueOnce(SESSION);
    const context = new RouterContextProvider();
    const shared = request();

    await requiredAuth(middlewareArgs(shared, context), async () => {
      return new Response("next");
    });
    expect(requireUser(context).name).toBe("Ada Lovelace");

    const updated = {
      ...SESSION,
      user: { ...SESSION.user, name: "Ada B. Lovelace" },
    };
    api.getSession.mockResolvedValueOnce(updated);

    await refreshSession(context, shared);

    expect(requireSession(context)).toEqual(updated);
    expect(api.getSession).toHaveBeenCalledTimes(2);
  });
});

describe("optionalSession", () => {
  beforeEach(() => {
    api.getSession.mockReset();
  });

  it("returns the session for a signed-in visitor", async () => {
    api.getSession.mockResolvedValue(SESSION);

    await expect(optionalSession(request("/"))).resolves.toEqual(SESSION);
  });

  it("returns null for a guest", async () => {
    api.getSession.mockResolvedValue(null);

    await expect(optionalSession(request("/"))).resolves.toBeNull();
  });

  it("treats a failed lookup as signed out instead of throwing", async () => {
    api.getSession.mockRejectedValue(new Error("database is down"));

    await expect(optionalSession(request("/"))).resolves.toBeNull();
  });
});

describe("requireGuest", () => {
  beforeEach(() => {
    api.getSession.mockReset();
  });

  it("sends signed-in visitors to the dashboard", async () => {
    api.getSession.mockResolvedValue(SESSION);

    const response = await redirectFromAsync(() => requireGuest(request()));

    expect(locationOf(response)).toBe("/dashboard");
  });

  it("lets signed-out visitors through", async () => {
    api.getSession.mockResolvedValue(null);

    await expect(requireGuest(request("/login"))).resolves.toBeUndefined();
  });

  it("looks the session up once per request", async () => {
    api.getSession.mockResolvedValue(null);
    const shared = request("/login");

    await requireGuest(shared);
    await requireGuest(shared);

    expect(api.getSession).toHaveBeenCalledOnce();
  });
});
