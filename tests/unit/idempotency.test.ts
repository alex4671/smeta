import { describe, expect, it } from "vitest";

import {
  idempotencyKey,
  isValidIdempotencyKey,
} from "../../app/lib/email/idempotency.server";

/** Better Auth's verification token is a signed JWT, far over the cap. */
const JWT = "eyJhbGciOiJIUzI1NiJ9." + "a".repeat(400) + ".signature";

describe("idempotencyKey", () => {
  it("fits a JWT-derived key inside Nightmail's 200 character limit", () => {
    const key = idempotencyKey("verify", JWT);

    expect(key.length).toBeLessThanOrEqual(200);
    expect(isValidIdempotencyKey(key)).toBe(true);
  });

  it("is stable for a retry of the same token", () => {
    expect(idempotencyKey("verify", JWT)).toBe(idempotencyKey("verify", JWT));
  });

  it("changes when a new token is issued, so a resend is not deduped", () => {
    expect(idempotencyKey("verify", JWT)).not.toBe(
      idempotencyKey("verify", JWT + "x"),
    );
  });

  it("keeps prefixes distinct", () => {
    expect(idempotencyKey("reset", "abc")).not.toBe(
      idempotencyKey("verify", "abc"),
    );
  });
});

describe("isValidIdempotencyKey", () => {
  it("accepts printable ASCII", () => {
    expect(isValidIdempotencyKey("welcome-abc_123.~")).toBe(true);
  });

  it("rejects empty, over-long and non-ASCII keys", () => {
    expect(isValidIdempotencyKey("")).toBe(false);
    expect(isValidIdempotencyKey("a".repeat(201))).toBe(false);
    expect(isValidIdempotencyKey("welcome-é")).toBe(false);
    expect(isValidIdempotencyKey("line\nbreak")).toBe(false);
  });
});
