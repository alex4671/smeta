import { describe, expect, it } from "vitest";

import {
  consumeShareRateLimit,
  resetRateLimits,
  SHARE_RATE_LIMITS,
} from "../../app/lib/auth/rate-limit.server";

function requestFrom(ip: string): Request {
  return new Request("http://app.test/s/token", {
    headers: { "x-forwarded-for": ip },
  });
}

describe("public share rate limits", () => {
  it("counts the page and the PDF in separate buckets", () => {
    resetRateLimits();
    const now = Date.now();
    const request = requestFrom("203.0.113.10");
    const token = "a".repeat(43);

    for (let index = 0; index < SHARE_RATE_LIMITS.pageByViewer.limit; index++) {
      expect(consumeShareRateLimit("page", request, token, now).allowed).toBe(
        true,
      );
    }

    const blocked = consumeShareRateLimit("page", request, token, now);

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Another link from the same address is a different bucket...
    expect(
      consumeShareRateLimit("page", request, "b".repeat(43), now).allowed,
    ).toBe(true);
    // ...and the PDF of the blocked page has not been touched.
    expect(consumeShareRateLimit("pdf", request, token, now).allowed).toBe(
      true,
    );
    // The same link opened from another address is also separate.
    expect(
      consumeShareRateLimit("page", requestFrom("203.0.113.11"), token, now)
        .allowed,
    ).toBe(true);
  });

  it("lets the page through again after the window resets", () => {
    resetRateLimits();
    const now = Date.now();
    const request = requestFrom("203.0.113.12");
    const token = "c".repeat(43);

    for (let index = 0; index < SHARE_RATE_LIMITS.pageByViewer.limit; index++) {
      consumeShareRateLimit("page", request, token, now);
    }

    expect(consumeShareRateLimit("page", request, token, now).allowed).toBe(
      false,
    );
    expect(
      consumeShareRateLimit(
        "page",
        request,
        token,
        now + SHARE_RATE_LIMITS.pageByViewer.windowMs,
      ).allowed,
    ).toBe(true);
  });
});
