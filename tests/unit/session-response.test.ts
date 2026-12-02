import { describe, expect, it } from "vitest";

import { hasSessionCookie } from "../../app/lib/auth/session-response.server";

function response(...cookies: string[]): Response {
  const headers = new Headers();

  for (const cookie of cookies) headers.append("Set-Cookie", cookie);

  return new Response(null, { headers });
}

describe("hasSessionCookie", () => {
  it("finds the app's prefixed session cookie", () => {
    expect(
      hasSessionCookie(response("starter.session_token=abc; Path=/; HttpOnly")),
    ).toBe(true);
  });

  it("finds a secure-prefixed session cookie", () => {
    expect(
      hasSessionCookie(
        response("__Secure-starter.session_token=abc; Path=/; HttpOnly"),
      ),
    ).toBe(true);
  });

  it("finds a session cookie among unrelated cookies", () => {
    expect(
      hasSessionCookie(
        response("starter.state=abc; Path=/", "starter.session_token=def"),
      ),
    ).toBe(true);
  });

  it("ignores non-session cookies", () => {
    expect(hasSessionCookie(response("starter.session=abc"))).toBe(false);
    expect(hasSessionCookie(response("starter.session_token_name=abc"))).toBe(
      false,
    );
    expect(hasSessionCookie(response())).toBe(false);
  });
});
