import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  clientIp,
  consumeRateLimit,
  rateLimitMessage,
  resetRateLimits,
  type RateLimitRule,
} from "../../app/lib/auth/rate-limit.server";

const RULE: RateLimitRule = { limit: 2, windowMs: 60_000 };

describe("consumeRateLimit", () => {
  beforeEach(() => {
    resetRateLimits();
  });

  it("allows attempts up to the limit and reports what is left", () => {
    const now = 1_000;

    expect(consumeRateLimit("key", RULE, now)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    expect(consumeRateLimit("key", RULE, now)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });
  });

  it("blocks the next attempt and reports when the window opens", () => {
    consumeRateLimit("key", RULE, 1_000);
    consumeRateLimit("key", RULE, 1_000);

    expect(consumeRateLimit("key", RULE, 31_000)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 30,
    });
  });

  it("starts a fresh window after the old one expires", () => {
    consumeRateLimit("key", RULE, 1_000);
    consumeRateLimit("key", RULE, 1_000);

    expect(consumeRateLimit("key", RULE, 61_000)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
  });

  it("keeps separate keys independent", () => {
    consumeRateLimit("one", RULE, 1_000);
    consumeRateLimit("one", RULE, 1_000);

    expect(consumeRateLimit("two", RULE, 1_000).allowed).toBe(true);
  });
});

function withForwarded(value: string): Request {
  return new Request("http://localhost/login", {
    headers: { "x-forwarded-for": value },
  });
}

describe("clientIp", () => {
  afterEach(() => {
    delete process.env.AUTH_TRUSTED_PROXY_HOPS;
  });

  it("uses the hop the trusted proxy appended, not a spoofed prefix", () => {
    // The client sends "1.2.3.4"; the proxy appends the address it saw.
    expect(clientIp(withForwarded("1.2.3.4, 203.0.113.9"))).toBe("203.0.113.9");
  });

  it("accepts a single-entry chain", () => {
    expect(clientIp(withForwarded("203.0.113.9"))).toBe("203.0.113.9");
  });

  it("counts the configured number of proxies from the right", () => {
    process.env.AUTH_TRUSTED_PROXY_HOPS = "2";

    expect(clientIp(withForwarded("1.2.3.4, 203.0.113.9, 10.0.0.2"))).toBe(
      "203.0.113.9",
    );
  });

  it("fails closed when the chain is shorter than the configured proxies", () => {
    process.env.AUTH_TRUSTED_PROXY_HOPS = "2";

    expect(clientIp(withForwarded("203.0.113.9"))).toBe("unknown");
  });

  it("never trusts X-Real-IP or a missing header", () => {
    expect(
      clientIp(
        new Request("http://localhost/login", {
          headers: { "x-real-ip": "203.0.113.7" },
        }),
      ),
    ).toBe("unknown");
    expect(clientIp(new Request("http://localhost/login"))).toBe("unknown");
  });

  it("fails closed when no proxy hop is configured", () => {
    process.env.AUTH_TRUSTED_PROXY_HOPS = "0";

    expect(clientIp(withForwarded("203.0.113.9"))).toBe("unknown");
  });
});

describe("rateLimitMessage", () => {
  it("uses seconds for a short wait", () => {
    expect(
      rateLimitMessage({ allowed: false, remaining: 0, retryAfterSeconds: 45 }),
    ).toBe("Слишком много попыток. Повторите через 45 сек.");
  });

  it("rounds a longer wait up to whole minutes", () => {
    expect(
      rateLimitMessage({ allowed: false, remaining: 0, retryAfterSeconds: 61 }),
    ).toBe("Слишком много попыток. Повторите через 2 мин.");
  });
});
