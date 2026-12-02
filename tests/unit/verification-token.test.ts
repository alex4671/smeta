import { describe, expect, it } from "vitest";

import { readEmailVerificationToken } from "../../app/lib/auth/verification-token.server";

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function token(claims: Record<string, unknown>): string {
  return [
    encode({ alg: "HS256", typ: "JWT" }),
    encode(claims),
    "signature",
  ].join(".");
}

describe("readEmailVerificationToken", () => {
  it("reads a sign-up link", () => {
    const result = readEmailVerificationToken(
      token({ email: "ada@example.com", userId: "u1" }),
    );

    expect(result).toEqual({
      kind: "signup",
      userId: "u1",
      email: "ada@example.com",
    });
  });

  it("reads a change-of-address link", () => {
    const result = readEmailVerificationToken(
      token({
        email: "old@example.com",
        updateTo: "new@example.com",
        requestType: "change-email-verification",
        userId: "u1",
      }),
    );

    expect(result).toEqual({
      kind: "change-email",
      userId: "u1",
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });
  });

  it("treats a change without a user binding as a plain confirmation", () => {
    const result = readEmailVerificationToken(
      token({
        email: "old@example.com",
        updateTo: "new@example.com",
        requestType: "change-email-verification",
      }),
    );

    expect(result?.kind).toBe("signup");
  });

  it("returns null for anything that is not a token", () => {
    expect(readEmailVerificationToken("")).toBeNull();
    expect(readEmailVerificationToken("not-a-token")).toBeNull();
    expect(readEmailVerificationToken("a.b.c")).toBeNull();
    expect(
      readEmailVerificationToken(
        ["a", Buffer.from("{}").toString("base64url"), "c"].join("."),
      ),
    ).toBeNull();
  });
});
