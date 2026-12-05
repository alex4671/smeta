import { describe, expect, it } from "vitest";

import {
  appendVary,
  applyDynamicCacheHeaders,
  compressResponse,
  isSessionDocument,
} from "../../server/app.js";

function request(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/dashboard", { headers });
}

function html(headers: Record<string, string> = {}): Response {
  return new Response("dashboard", {
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

describe("appendVary", () => {
  it("sets the token when there is no Vary header", () => {
    expect(appendVary(new Headers(), "Cookie").get("vary")).toBe("Cookie");
  });

  it("appends without clobbering existing tokens", () => {
    expect(
      appendVary(new Headers({ vary: "Origin" }), "Cookie").get("vary"),
    ).toBe("Origin, Cookie");
    expect(
      appendVary(
        new Headers({ vary: "Origin, Accept-Encoding" }),
        "Cookie",
      ).get("vary"),
    ).toBe("Origin, Accept-Encoding, Cookie");
  });

  it("does not duplicate a token that is already present", () => {
    expect(
      appendVary(new Headers({ vary: "Origin, cookie" }), "Cookie").get("vary"),
    ).toBe("Origin, cookie");
  });
  it("leaves a wildcard Vary header alone", () => {
    expect(appendVary(new Headers({ vary: "*" }), "Cookie").get("vary")).toBe(
      "*",
    );
  });
});

describe("isSessionDocument", () => {
  it("matches HTML documents and single-fetch payloads", () => {
    expect(isSessionDocument(request(), html())).toBe(true);
    expect(
      isSessionDocument(
        new Request("http://localhost/dashboard.data"),
        new Response("{}", { headers: { "content-type": "text/x-script" } }),
      ),
    ).toBe(true);
  });

  it("leaves API, PDF and other dynamic bodies alone", () => {
    expect(
      isSessionDocument(
        request(),
        new Response("{}", { headers: { "content-type": "application/json" } }),
      ),
    ).toBe(false);
    expect(
      isSessionDocument(
        request(),
        new Response("%PDF", {
          headers: { "content-type": "application/pdf" },
        }),
      ),
    ).toBe(false);
  });
});

describe("applyDynamicCacheHeaders", () => {
  it("always varies a document by Cookie", () => {
    const response = applyDynamicCacheHeaders(request(), html());

    expect(response.headers.get("vary")).toBe("Cookie");
    expect(response.headers.get("cache-control")).toBeNull();
  });

  it("makes a cookie-bearing document private and unstorable", () => {
    const response = applyDynamicCacheHeaders(
      request({ cookie: "session=abc" }),
      html({ vary: "Origin" }),
    );

    expect(response.headers.get("vary")).toBe("Origin, Cookie");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("keeps anonymous caching as the route left it", () => {
    const response = applyDynamicCacheHeaders(
      request(),
      html({ "cache-control": "public, max-age=60" }),
    );

    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
  });

  it("marks a cookie-bearing single-fetch payload private", () => {
    const response = applyDynamicCacheHeaders(
      new Request("http://localhost/dashboard.data", {
        headers: { cookie: "session=abc" },
      }),
      new Response("{}", { headers: { "content-type": "text/x-script" } }),
    );

    expect(response.headers.get("vary")).toBe("Cookie");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("never caches a password reset page even without a cookie", () => {
    const response = applyDynamicCacheHeaders(
      new Request("http://localhost/reset-password?token=secret"),
      html(),
    );

    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("never caches an email verification page even without a cookie", () => {
    const response = applyDynamicCacheHeaders(
      new Request("http://localhost/verify-email?token=secret"),
      html(),
    );

    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("returns non-document responses untouched", () => {
    const response = new Response("{}", {
      headers: { "content-type": "application/json" },
    });

    expect(
      applyDynamicCacheHeaders(request({ cookie: "session=abc" }), response),
    ).toBe(response);
  });

  it("composes with gzip instead of replacing Accept-Encoding", () => {
    const gzipped = compressResponse(
      request({ "accept-encoding": "gzip" }),
      new Response("x".repeat(2048), {
        headers: { "content-type": "text/html" },
      }),
    );
    const response = applyDynamicCacheHeaders(
      request({ "accept-encoding": "gzip", cookie: "session=abc" }),
      gzipped,
    );

    expect(response.headers.get("vary")).toBe("Accept-Encoding, Cookie");
    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});
