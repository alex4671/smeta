import { describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signOut: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));

import { action, loader } from "../../app/routes/api.logout";

function request(): Request {
  return new Request("http://localhost/api/logout", {
    method: "POST",
    headers: { cookie: "starter.session=abc" },
  });
}

async function thrownFrom(run: () => unknown): Promise<Response> {
  try {
    await run();
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }

  throw new Error("expected a thrown Response");
}

describe("logout route", () => {
  it("refuses a GET with 405 and an Allow header", async () => {
    const response = await thrownFrom(() => loader());

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  it("clears the session cookie and sends the browser home", async () => {
    const cookie = "starter.session=; Max-Age=0; Path=/; HttpOnly";
    api.signOut.mockResolvedValue(
      new Response(null, { status: 200, headers: { "set-cookie": cookie } }),
    );

    const response = await thrownFrom(() =>
      action({
        request: request(),
      } as unknown as Parameters<typeof action>[0]),
    );

    expect(response.status).toBe(302);
    expect(
      new URL(response.headers.get("location")!, "http://localhost").pathname,
    ).toBe("/");
    expect(response.headers.getSetCookie()).toEqual([cookie]);
    expect(api.signOut).toHaveBeenCalledWith(
      expect.objectContaining({ asResponse: true }),
    );
  });
});
