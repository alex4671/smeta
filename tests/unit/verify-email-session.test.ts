import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const updateUser = vi.fn<
    (userId: string, data: { emailVerified: boolean }) => Promise<void>
  >(async () => {});

  return {
    api: {
      verifyEmail: vi.fn<(options: unknown) => Promise<Response>>(),
      getSession: vi.fn<(options: unknown) => Promise<unknown>>(),
    },
    context: { internalAdapter: { updateUser } },
    followUps: {
      sendVerificationFollowUps: vi.fn<(request: unknown) => Promise<void>>(
        async () => {},
      ),
    },
  };
});

vi.mock("../../app/lib/auth/auth.server", () => ({
  auth: { api: mocks.api, $context: Promise.resolve(mocks.context) },
}));
vi.mock(
  "../../app/lib/auth/verification-follow-ups.server",
  () => mocks.followUps,
);

import { loader } from "../../app/routes/verify-email";
import { signVerificationToken } from "../helpers/verification-token";

function request(url: string): Request {
  return new Request("http://localhost" + url);
}

async function load(url: string) {
  return loader({
    request: request(url),
  } as unknown as Parameters<typeof loader>[0]);
}

function dataOf(result: unknown): unknown {
  return (result as { data?: unknown }).data;
}

describe("verify-email loader session and verification outcomes", () => {
  beforeEach(() => {
    mocks.api.verifyEmail.mockReset();
    mocks.api.getSession.mockReset();
    mocks.context.internalAdapter.updateUser.mockClear();
    mocks.followUps.sendVerificationFollowUps.mockClear();
  });

  it("does not claim a session when a repeated link creates none", async () => {
    const token = signVerificationToken({
      email: "ada@example.com",
      userId: "u1",
    });
    mocks.api.verifyEmail.mockResolvedValue(
      new Response(null, { status: 200 }),
    );
    mocks.api.getSession.mockResolvedValue(null);

    const result = await load("/verify-email?token=" + token);

    expect(dataOf(result)).toEqual({
      status: "verified",
      via: "signup",
      email: "ada@example.com",
    });
    expect(mocks.api.getSession).toHaveBeenCalledWith({
      headers: expect.any(Headers),
    });
    expect(mocks.context.internalAdapter.updateUser).not.toHaveBeenCalled();
  });

  it("reports a session when verification issues the session cookie", async () => {
    const token = signVerificationToken({
      email: "ada@example.com",
      userId: "u1",
    });
    mocks.api.verifyEmail.mockResolvedValue(
      new Response(null, {
        status: 200,
        headers: {
          "set-cookie": "starter.session_token=abc; Path=/; HttpOnly",
        },
      }),
    );

    const result = await load("/verify-email?token=" + token);

    expect(dataOf(result)).toEqual({
      status: "verified",
      via: "signup",
      email: "ada@example.com",
      signedIn: true,
    });
    expect(mocks.api.getSession).not.toHaveBeenCalled();
  });

  it("reports a session the visitor already had", async () => {
    const token = signVerificationToken({
      email: "ada@example.com",
      userId: "u1",
    });
    mocks.api.verifyEmail.mockResolvedValue(
      new Response(null, { status: 200 }),
    );
    mocks.api.getSession.mockResolvedValue({ user: { id: "u1" } });

    const result = await load("/verify-email?token=" + token);

    expect(dataOf(result)).toMatchObject({
      status: "verified",
      email: "ada@example.com",
      signedIn: true,
    });
  });

  it("keeps the confirmation page working when the session lookup fails", async () => {
    const token = signVerificationToken({
      email: "ada@example.com",
      userId: "u1",
    });
    mocks.api.verifyEmail.mockResolvedValue(
      new Response(null, { status: 200 }),
    );
    mocks.api.getSession.mockRejectedValue(new Error("database unavailable"));

    const result = await load("/verify-email?token=" + token);

    expect(dataOf(result)).toEqual({
      status: "verified",
      via: "signup",
      email: "ada@example.com",
    });
  });

  it("marks a changed address verified after the visitor confirms it", async () => {
    const token = signVerificationToken({
      email: "old@example.com",
      updateTo: "new@example.com",
      requestType: "change-email-verification",
      userId: "u1",
    });
    mocks.api.verifyEmail.mockResolvedValue(
      new Response(null, { status: 200 }),
    );
    mocks.api.getSession.mockResolvedValue(null);

    const result = await load("/verify-email?token=" + token);

    expect(dataOf(result)).toEqual({
      status: "verified",
      via: "change-email",
      email: "new@example.com",
    });
    expect(mocks.context.internalAdapter.updateUser).toHaveBeenCalledWith(
      "u1",
      {
        emailVerified: true,
      },
    );
    expect(mocks.followUps.sendVerificationFollowUps).toHaveBeenCalledWith({
      kind: "change-email",
      userId: "u1",
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });
  });
});
