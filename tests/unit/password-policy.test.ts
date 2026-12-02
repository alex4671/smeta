import { describe, expect, it } from "vitest";

import { passwordIssue } from "../../app/lib/auth/password-policy";

describe("passwordIssue", () => {
  it("rejects a password below the minimum", () => {
    expect(passwordIssue("short")).toBe("Используйте не менее 8 символов.");
  });

  it("accepts the minimum length", () => {
    expect(passwordIssue("12345678")).toBeNull();
  });

  it("accepts the maximum length", () => {
    expect(passwordIssue("1".repeat(128))).toBeNull();
  });

  it("rejects a password above the maximum", () => {
    expect(passwordIssue("1".repeat(129))).toBe(
      "Используйте не более 128 символов.",
    );
  });
});
