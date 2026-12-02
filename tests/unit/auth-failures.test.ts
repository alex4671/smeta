import { afterEach, describe, expect, it, vi } from "vitest";

import { callAuthApi } from "../../app/lib/auth/auth-error.server";

describe("callAuthApi", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the response when the call succeeds", async () => {
    const response = new Response(null, { status: 200 });

    await expect(
      callAuthApi(async () => response, "fallback"),
    ).resolves.toEqual({ ok: true, response });
  });

  it("reads a returned failure body", async () => {
    const result = await callAuthApi(
      async () =>
        new Response(
          JSON.stringify({
            message: "Invalid password",
            code: "INVALID_PASSWORD",
          }),
          {
            status: 400,
            headers: { "content-type": "application/json" },
          },
        ),
      "fallback",
    );

    expect(result).toEqual({
      ok: false,
      failure: {
        message: "Неверный пароль",
        code: "INVALID_PASSWORD",
        status: 400,
      },
    });
  });

  it("turns a thrown provider error into the generic failure", async () => {
    // A mail provider rejection surfaces as a thrown error whose message is
    // the provider's payload. None of it may reach the returned failure.
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const leaked = new Error(
      "Recipient bounce@example.com is not eligible (hard_bounce) req_123",
    );

    const result = await callAuthApi(async () => {
      throw leaked;
    }, "We could not send the email.");

    expect(result).toEqual({
      ok: false,
      failure: { message: "We could not send the email.", status: 502 },
    });
    expect(JSON.stringify(result)).not.toContain("hard_bounce");
    expect(log).toHaveBeenCalledOnce();
  });
});
