import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { applied, rejected } from "../../app/lib/state-machine";

describe("transition outcome", () => {
  it("carries the next state on an applied transition", () => {
    const outcome = applied({ status: "active" });

    expect(outcome).toEqual({ applied: true, next: { status: "active" } });
  });

  it("carries a named reason and no next state when rejected", () => {
    const outcome = rejected("subscription_stopped");

    expect(outcome).toEqual({
      applied: false,
      reason: "subscription_stopped",
    });
    expect("next" in outcome).toBe(false);
  });

  it("never puts a next state on a rejected transition", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (reason) => {
        const outcome = rejected(reason);

        expect(outcome.applied).toBe(false);
        expect(outcome.reason).toBe(reason);
        expect("next" in outcome).toBe(false);
      }),
    );
  });
});
