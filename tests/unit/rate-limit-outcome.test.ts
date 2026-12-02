import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  rateLimitOutcome,
  type RateLimitResult,
} from "../../app/lib/auth/rate-limit.server";

describe("rate limit outcome", () => {
  it("names an allowed attempt and what is left", () => {
    expect(
      rateLimitOutcome({ allowed: true, remaining: 3, retryAfterSeconds: 0 }),
    ).toEqual({ phase: "allowed", remaining: 3 });
  });

  it("names a blocked attempt and when the window opens", () => {
    expect(
      rateLimitOutcome({ allowed: false, remaining: 0, retryAfterSeconds: 45 }),
    ).toEqual({ phase: "blocked", retryAfterSeconds: 45 });
  });

  it("keeps every consumed result inside the union", () => {
    fc.assert(
      fc.property(
        fc.record({
          allowed: fc.boolean(),
          remaining: fc.nat({ max: 10_000 }),
          retryAfterSeconds: fc.nat({ max: 86_400 }),
        }),
        (result) => {
          const outcome = rateLimitOutcome(result);

          expect(["allowed", "blocked"]).toContain(outcome.phase);
          expect(outcome.phase === "allowed").toBe(result.allowed);
          expect(
            outcome.phase === "allowed"
              ? outcome.remaining
              : outcome.retryAfterSeconds,
          ).toBe(result.allowed ? result.remaining : result.retryAfterSeconds);
        },
      ),
    );
  });

  it("never reports a blocked outcome without a positive wait", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 86_400 }), (retryAfterSeconds) => {
        const result: RateLimitResult = {
          allowed: false,
          remaining: 0,
          retryAfterSeconds,
        };

        const outcome = rateLimitOutcome(result);

        if (outcome.phase !== "blocked") throw new Error("expected blocked");

        expect(outcome.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      }),
    );
  });
});
