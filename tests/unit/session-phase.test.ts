import fc from "fast-check";
import { RouterContextProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getSession: vi.fn<(options: unknown) => Promise<unknown>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import type { Session } from "../../app/lib/auth/auth.server";
import { sessionPhase } from "../../app/lib/auth/session-phase";
import { requiredAuth, requireGuest } from "../../app/lib/auth/session.server";

function session(emailVerified: boolean): Session {
  return {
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
      emailVerified,
      image: null,
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-01"),
    },
  };
}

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

function middlewareArgs(req: Request, context: RouterContextProvider) {
  return { request: req, context, params: {} } as unknown as Parameters<
    typeof requiredAuth
  >[0];
}

describe("session phase", () => {
  const verified = session(true);
  const unverified = session(false);

  const cases: Array<{
    name: string;
    signedIn: Session | null;
    verificationRequired: boolean;
    expected: ReturnType<typeof sessionPhase<Session>>;
  }> = [
    {
      name: "a visitor without a session",
      signedIn: null,
      verificationRequired: false,
      expected: { phase: "guest" },
    },
    {
      name: "a visitor without a session under the required flag",
      signedIn: null,
      verificationRequired: true,
      expected: { phase: "guest" },
    },
    {
      name: "a verified account",
      signedIn: verified,
      verificationRequired: false,
      expected: { phase: "signed_in", session: verified },
    },
    {
      name: "a verified account under the required flag",
      signedIn: verified,
      verificationRequired: true,
      expected: { phase: "signed_in", session: verified },
    },
    {
      name: "an unverified account in the optional deployment",
      signedIn: unverified,
      verificationRequired: false,
      expected: { phase: "signed_in", session: unverified },
    },
    {
      name: "an unverified account when the deployment requires verification",
      signedIn: unverified,
      verificationRequired: true,
      expected: { phase: "verification_required", session: unverified },
    },
  ];

  for (const entry of cases) {
    it("names " + entry.name, () => {
      expect(
        sessionPhase(entry.signedIn, {
          verificationRequired: entry.verificationRequired,
        }),
      ).toEqual(entry.expected);
    });
  }

  it("always returns a member of the phase union", () => {
    fc.assert(
      fc.property(
        fc.option(fc.boolean(), { nil: null }),
        fc.boolean(),
        (emailVerified, verificationRequired) => {
          const signedIn =
            emailVerified === null ? null : session(emailVerified);
          const phase = sessionPhase(signedIn, { verificationRequired });
          const expectedPhase =
            !signedIn || emailVerified || !verificationRequired
              ? signedIn
                ? "signed_in"
                : "guest"
              : "verification_required";

          expect(phase).toEqual(
            signedIn === null
              ? { phase: "guest" }
              : { phase: expectedPhase, session: signedIn },
          );
        },
      ),
    );
  });
});

describe("guards read the session phase", () => {
  beforeEach(() => {
    api.getSession.mockReset();
  });

  it("keeps an unverified account signed in while verification is optional", async () => {
    api.getSession.mockResolvedValue(session(false));
    const next = vi.fn<() => Promise<Response>>(
      async () => new Response("next"),
    );

    const response = await requiredAuth(
      middlewareArgs(request(), new RouterContextProvider()),
      next,
    );

    expect(response).toBeInstanceOf(Response);
    expect(await (response as Response).text()).toBe("next");
    expect(next).toHaveBeenCalledOnce();
  });

  it("lets a guest through the guest guard", async () => {
    api.getSession.mockResolvedValue(null);

    await expect(requireGuest(request())).resolves.toBeUndefined();
  });

  it("logs the guest decision as a rejected transition", async () => {
    api.getSession.mockResolvedValue(null);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const next = vi.fn<() => Promise<Response>>(
      async () => new Response("next"),
    );

    await redirectFromAsync(() =>
      requiredAuth(
        middlewareArgs(request(), new RouterContextProvider()),
        next,
      ),
    );

    const entries = info.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );

    expect(entries).toContainEqual(
      expect.objectContaining({
        machine: "session",
        from: "guest",
        event: "auth_guard",
        to: "guest",
        outcome: "rejected",
        reason: "no_session",
      }),
    );
  });
});
