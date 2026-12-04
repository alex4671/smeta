import { afterEach, describe, expect, it, vi } from "vitest";

import { canonicalUrl, publicOrigin } from "../../app/lib/seo/origin.server";

function request(path = "/ceny/moskva?utm_source=yandex") {
  return new Request("https://request.example" + path);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("publicOrigin", () => {
  it("prefers PUBLIC_ORIGIN over BETTER_AUTH_URL and the request", () => {
    vi.stubEnv("PUBLIC_ORIGIN", "https://smeta.example/path");
    vi.stubEnv("BETTER_AUTH_URL", "https://auth.example");

    expect(publicOrigin(request())).toBe("https://smeta.example");
  });

  it("falls back to BETTER_AUTH_URL when PUBLIC_ORIGIN is invalid", () => {
    vi.stubEnv("PUBLIC_ORIGIN", "not a url");
    vi.stubEnv("BETTER_AUTH_URL", "https://auth.example/");

    expect(publicOrigin(request())).toBe("https://auth.example");
  });

  it("uses the request origin when nothing valid is configured", () => {
    vi.stubEnv("PUBLIC_ORIGIN", "");
    vi.stubEnv("BETTER_AUTH_URL", "ftp://auth.example");

    expect(publicOrigin(request())).toBe("https://request.example");
  });
});

describe("canonicalUrl", () => {
  it("drops the query and the trailing slash", () => {
    vi.stubEnv("PUBLIC_ORIGIN", "https://smeta.example");
    vi.stubEnv("BETTER_AUTH_URL", "");

    expect(canonicalUrl(request("/ceny/moskva/?utm_source=yandex"))).toBe(
      "https://smeta.example/ceny/moskva",
    );
    expect(canonicalUrl(request("/?yclid=1"), "/")).toBe(
      "https://smeta.example/",
    );
  });
});
