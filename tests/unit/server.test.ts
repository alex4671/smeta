import path from "node:path";

import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

import {
  bootBuild,
  compressResponse,
  displayLogUrl,
  isHealthPath,
  parseAllowedActionOrigins,
  resolveAssetPaths,
  shouldCompress,
} from "../../server/app.js";

/**
 * The production server module is judged through its interface: the pure
 * transforms that used to be private to server.js, plus the gzip decision that
 * only a build + Playwright could reach before.
 */

function get(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/", { headers });
}

function htmlResponse(headers: Record<string, string> = {}): Response {
  return new Response("x".repeat(2048), {
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

async function gunzip(response: Response): Promise<string> {
  const body = response.body;
  if (!body) throw new Error("expected a compressed body");
  return new Response(body.pipeThrough(new DecompressionStream("gzip"))).text();
}

function buildManifest(publicPath: string) {
  return { assetsBuildDirectory: "build/client", publicPath };
}

describe("resolveAssetPaths", () => {
  const cwd = path.resolve("/srv/app");

  it("resolves the asset directory against the working directory", () => {
    expect(resolveAssetPaths(buildManifest("/"), cwd)).toEqual({
      assetsBuildDirectory: path.resolve(cwd, "build/client"),
      assetsBase: "/assets",
    });
  });

  it.each([
    ["/", "/assets"],
    ["/static", "/static/assets"],
    ["/static/", "/static/assets"],
    ["static", "/static/assets"],
  ])("normalises publicPath %s to %s", (publicPath, assetsBase) => {
    expect(resolveAssetPaths(buildManifest(publicPath), cwd).assetsBase).toBe(
      assetsBase,
    );
  });

  it("always produces a rooted asset URL", () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z0-9-]+$/), { maxLength: 3 }),
        (segments) => {
          const { assetsBase } = resolveAssetPaths(
            buildManifest(segments.join("/")),
            cwd,
          );

          expect(assetsBase.startsWith("/")).toBe(true);
          expect(assetsBase.endsWith("/assets")).toBe(true);
        },
      ),
    );
  });
});

describe("parseAllowedActionOrigins", () => {
  it("returns undefined when nothing usable is configured", () => {
    expect(parseAllowedActionOrigins(undefined)).toBeUndefined();
    expect(parseAllowedActionOrigins("")).toBeUndefined();
    expect(parseAllowedActionOrigins(" , ,")).toBeUndefined();
  });

  it("trims entries and keeps wildcards", () => {
    expect(parseAllowedActionOrigins("example.com, *.example.com ,")).toEqual([
      "example.com",
      "*.example.com",
    ]);
  });

  it("never returns an empty entry", () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const origins = parseAllowedActionOrigins(value) ?? [];

        for (const origin of origins) {
          expect(origin).toBe(origin.trim());
          expect(origin.length).toBeGreaterThan(0);
        }
      }),
    );
  });
});

describe("isHealthPath", () => {
  it("matches only the exact health route", () => {
    expect(isHealthPath("/api/health")).toBe(true);
    expect(isHealthPath("/api/health/")).toBe(false);
    expect(isHealthPath("/api/healthz")).toBe(false);
    expect(isHealthPath("/")).toBe(false);
  });
});

describe("displayLogUrl", () => {
  it("returns the same URL object when no rewrite is needed", () => {
    const url = new URL("http://localhost/users?page=2");

    expect(displayLogUrl(url)).toBe(url);
  });

  it("maps the root single-fetch request to the route it belongs to", () => {
    const display = displayLogUrl(new URL("http://localhost/_.data?index"));

    expect(display.pathname).toBe("/");
    expect(display.search).toBe("?index");
  });

  it("keeps nested routes and strips only the single-fetch suffix", () => {
    expect(
      displayLogUrl(new URL("http://localhost/users/_.data")).pathname,
    ).toBe("/users/_");
    expect(displayLogUrl(new URL("http://localhost/users.data")).pathname).toBe(
      "/users",
    );
  });

  it("redacts one-time tokens from the query string", () => {
    const display = displayLogUrl(
      new URL("http://localhost/reset-password?token=secret&email=a@b.c"),
    );

    expect(display.searchParams.get("token")).toBe("[redacted]");
    expect(display.searchParams.get("email")).toBe("a@b.c");
    expect(display.href).not.toContain("secret");
  });

  it("redacts a public share token from the path", () => {
    expect(
      displayLogUrl(new URL("http://localhost/s/abc123/pdf")).pathname,
    ).toBe("/s/[redacted]/pdf");
    expect(
      displayLogUrl(new URL("http://localhost/audit/abc123/full")).pathname,
    ).toBe("/audit/[redacted]/full");
    expect(
      displayLogUrl(new URL("http://localhost/team/join/abc123")).pathname,
    ).toBe("/team/join/[redacted]");
  });

  it("redacts a token before stripping the single-fetch suffix", () => {
    expect(
      displayLogUrl(new URL("http://localhost/s/abc123.data?index")).pathname,
    ).toBe("/s/[redacted]");
  });

  it("strips exactly one .data suffix from any route", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\/[a-z]*\.data$/), (pathname) => {
        const display = displayLogUrl(new URL(`http://localhost${pathname}`));

        expect(display.pathname).toBe(pathname.slice(0, -".data".length));
        expect(display.origin).toBe("http://localhost");
      }),
    );
  });
});

describe("shouldCompress", () => {
  it("compresses a compressible body when gzip is accepted", () => {
    expect(
      shouldCompress(
        get({ "accept-encoding": "gzip, deflate" }),
        htmlResponse(),
      ),
    ).toBe(true);
  });

  it("matches the gzip token case-insensitively", () => {
    expect(
      shouldCompress(get({ "accept-encoding": "GZip" }), htmlResponse()),
    ).toBe(true);
  });

  it("refuses when the client does not accept gzip", () => {
    expect(shouldCompress(get(), htmlResponse())).toBe(false);
    expect(
      shouldCompress(get({ "accept-encoding": "br" }), htmlResponse()),
    ).toBe(false);
  });

  it("refuses HEAD, empty statuses and already-encoded bodies", () => {
    const headers = { "accept-encoding": "gzip" };

    expect(
      shouldCompress(
        new Request("http://localhost/", { method: "HEAD", headers }),
        htmlResponse(),
      ),
    ).toBe(false);
    expect(
      shouldCompress(
        get({ "accept-encoding": "gzip" }),
        new Response(null, { status: 204 }),
      ),
    ).toBe(false);
    expect(
      shouldCompress(
        get({ "accept-encoding": "gzip" }),
        new Response(null, { status: 304 }),
      ),
    ).toBe(false);
    expect(
      shouldCompress(
        get({ "accept-encoding": "gzip" }),
        htmlResponse({ "content-encoding": "br" }),
      ),
    ).toBe(false);
  });

  it("refuses responses with no body or no compressible type", () => {
    expect(
      shouldCompress(
        get({ "accept-encoding": "gzip" }),
        new Response(null, {
          headers: { "content-type": "text/html" },
        }),
      ),
    ).toBe(false);
    expect(
      shouldCompress(
        get({ "accept-encoding": "gzip" }),
        new Response("x".repeat(2048), {
          headers: { "content-type": "image/png" },
        }),
      ),
    ).toBe(false);
  });

  it("skips bodies below the threshold and compresses at it", () => {
    expect(
      shouldCompress(
        get({ "accept-encoding": "gzip" }),
        htmlResponse({ "content-length": "1023" }),
      ),
    ).toBe(false);
    expect(
      shouldCompress(
        get({ "accept-encoding": "gzip" }),
        htmlResponse({ "content-length": "1024" }),
      ),
    ).toBe(true);
  });

  it("never compresses a body below the threshold", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1023 }), (length) => {
        expect(
          shouldCompress(
            get({ "accept-encoding": "gzip" }),
            htmlResponse({ "content-length": String(length) }),
          ),
        ).toBe(false);
      }),
    );
  });

  it("compresses every status that can carry a body", () => {
    fc.assert(
      fc.property(
        fc
          .integer({ min: 200, max: 599 })
          .filter(
            (status) => status !== 204 && status !== 205 && status !== 304,
          ),
        (status) => {
          const response = new Response("x".repeat(2048), {
            status,
            headers: { "content-type": "text/html" },
          });

          expect(
            shouldCompress(get({ "accept-encoding": "gzip" }), response),
          ).toBe(true);
        },
      ),
    );
  });
});

describe("compressResponse", () => {
  const big = "hello ".repeat(400);

  it("gzips a compressible response and keeps the body intact", async () => {
    const compressed = compressResponse(
      get({ "accept-encoding": "gzip" }),
      new Response(big, {
        headers: {
          "content-type": "text/plain",
          "content-length": String(big.length),
          "cache-control": "no-store",
        },
      }),
    );

    expect(compressed.headers.get("content-encoding")).toBe("gzip");
    expect(compressed.headers.get("content-length")).toBeNull();
    expect(compressed.headers.get("vary")).toBe("Accept-Encoding");
    expect(compressed.headers.get("cache-control")).toBe("no-store");
    expect(await gunzip(compressed)).toBe(big);
  });

  it("appends to an existing Vary header without duplicating it", () => {
    const compressed = compressResponse(
      get({ "accept-encoding": "gzip" }),
      htmlResponse({ vary: "Origin" }),
    );

    expect(compressed.headers.get("vary")).toBe("Origin, Accept-Encoding");
    expect(
      compressResponse(
        get({ "accept-encoding": "gzip" }),
        htmlResponse({ vary: "Origin, Accept-Encoding" }),
      ).headers.get("vary"),
    ).toBe("Origin, Accept-Encoding");
  });

  it("returns the same response when it should not be compressed", () => {
    const response = htmlResponse({ "content-length": "10" });

    expect(compressResponse(get({ "accept-encoding": "gzip" }), response)).toBe(
      response,
    );
  });

  it("round-trips arbitrary ASCII bodies", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z ]{1024,1400}$/),
        async (body) => {
          const compressed = compressResponse(
            get({ "accept-encoding": "gzip" }),
            new Response(body, {
              headers: { "content-type": "text/html" },
            }),
          );

          expect(await gunzip(compressed)).toBe(body);
        },
      ),
    );
  });
});

describe("bootBuild", () => {
  it("runs the entry module's boot hook", () => {
    const boot = vi.fn<() => void>();

    bootBuild({ entry: { module: { boot } } } as never);

    expect(boot).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the build exposes no hook", () => {
    expect(() => bootBuild({ entry: { module: {} } } as never)).not.toThrow();
  });
});
