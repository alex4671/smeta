import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  verifyEmail: vi.fn<(options: unknown) => Promise<Response>>(),
}));

const followUps = vi.hoisted(() => ({
  sendVerificationFollowUps: vi.fn<(request: unknown) => Promise<void>>(
    async () => {},
  ),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/verification-follow-ups.server", () => followUps);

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

function statusOf(result: unknown): number | undefined {
  // React Router's `data()` omits the status when it is the ordinary 200.
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function dataOf(result: unknown): unknown {
  return (result as { data?: unknown }).data;
}

function headersOf(result: unknown): Headers {
  const init = (result as { init?: { headers?: HeadersInit } }).init;
  return new Headers(init?.headers);
}

describe("verify-email loader", () => {
  beforeEach(() => {
    api.verifyEmail.mockReset();
    followUps.sendVerificationFollowUps.mockClear();
  });

  it("rejects a link without a token without calling Better Auth", async () => {
    const result = await load("/verify-email");

    expect(statusOf(result)).toBe(400);
    expect(dataOf(result)).toEqual({
      status: "invalid",
      via: "signup",
      email: null,
    });
    expect(api.verifyEmail).not.toHaveBeenCalled();
    expect(followUps.sendVerificationFollowUps).not.toHaveBeenCalled();
  });

  it("confirms a sign-up address, forwards the session cookie and welcomes the account", async () => {
    const token = signVerificationToken({
      email: "ada@example.com",
      userId: "u1",
    });
    const cookie = "starter.session=abc; Path=/; HttpOnly";
    api.verifyEmail.mockResolvedValue(
      new Response(null, { status: 200, headers: { "set-cookie": cookie } }),
    );

    const result = await load("/verify-email?token=" + token);

    expect(statusOf(result)).toBe(200);
    expect(dataOf(result)).toEqual({
      status: "verified",
      via: "signup",
      email: "ada@example.com",
    });
    expect(headersOf(result).getSetCookie()).toEqual([cookie]);
    expect(followUps.sendVerificationFollowUps).toHaveBeenCalledWith({
      kind: "signup",
      userId: "u1",
      email: "ada@example.com",
    });
  });

  it("renders the change-of-address outcome for a change token", async () => {
    const token = signVerificationToken({
      email: "old@example.com",
      updateTo: "new@example.com",
      requestType: "change-email-verification",
      userId: "u1",
    });
    api.verifyEmail.mockResolvedValue(new Response(null, { status: 200 }));

    const result = await load("/verify-email?token=" + token);

    expect(dataOf(result)).toEqual({
      status: "verified",
      via: "change-email",
      email: "new@example.com",
    });
    expect(followUps.sendVerificationFollowUps).toHaveBeenCalledWith({
      kind: "change-email",
      userId: "u1",
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });
  });

  it("turns a rejected verification into the invalid page", async () => {
    api.verifyEmail.mockResolvedValue(
      new Response(JSON.stringify({ message: "Invalid token" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    );

    const result = await load(
      "/verify-email?token=" +
        signVerificationToken({ email: "ada@example.com" }),
    );

    expect(statusOf(result)).toBe(400);
    expect(dataOf(result)).toMatchObject({ status: "invalid" });
    expect(followUps.sendVerificationFollowUps).not.toHaveBeenCalled();
  });

  it("never lets a thrown provider failure escape as a 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.verifyEmail.mockRejectedValue(
      new Error("Recipient b@example.com is not eligible (hard_bounce)"),
    );

    const result = await load(
      "/verify-email?token=" +
        signVerificationToken({ email: "ada@example.com" }),
    );

    expect(statusOf(result)).toBe(400);
    expect(JSON.stringify(dataOf(result))).not.toContain("hard_bounce");
    expect(followUps.sendVerificationFollowUps).not.toHaveBeenCalled();
  });
});
