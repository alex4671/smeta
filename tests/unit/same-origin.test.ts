import { describe, expect, it } from "vitest";

import { isSameOriginRequest } from "../../app/lib/security/same-origin.server";

function request(origin?: string, url = "http://localhost:5173/api/logout") {
  return new Request(url, {
    method: "POST",
    headers: origin === undefined ? undefined : { origin },
  });
}

describe("isSameOriginRequest", () => {
  it("allows a non-browser request without an Origin header", () => {
    expect(isSameOriginRequest(request())).toBe(true);
  });

  it("allows the app's own origin", () => {
    expect(isSameOriginRequest(request("http://localhost:5173"))).toBe(true);
  });

  it("normalises default ports before comparing", () => {
    expect(
      isSameOriginRequest(
        request(
          "https://app.example.com:443",
          "https://app.example.com/api/logout",
        ),
      ),
    ).toBe(true);
  });

  it("rejects another origin", () => {
    expect(isSameOriginRequest(request("https://evil.example"))).toBe(false);
  });

  it("rejects an opaque null origin", () => {
    expect(isSameOriginRequest(request("null"))).toBe(false);
  });

  it("rejects an origin that is not a URL", () => {
    expect(isSameOriginRequest(request("not a url"))).toBe(false);
  });
});
