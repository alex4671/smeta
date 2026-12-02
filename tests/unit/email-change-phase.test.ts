import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateUser: vi.fn<
    (userId: string, data: { emailVerified: boolean }) => Promise<void>
  >(async () => {}),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({
  auth: {
    api: {},
    $context: Promise.resolve({
      internalAdapter: { updateUser: mocks.updateUser },
    }),
  },
}));

import {
  confirmedEmailChange,
  currentEmailChangePhase,
  requestedEmailChange,
} from "../../app/lib/auth/email-change-phase";
import { markAddressVerifiedAfterChange } from "../../app/lib/auth/email-verification.server";
import { readEmailVerificationToken } from "../../app/lib/auth/verification-token.server";
import { signVerificationToken } from "../helpers/verification-token";

const changeToken = signVerificationToken({
  email: "old@example.com",
  updateTo: "new@example.com",
  requestType: "change-email-verification",
  userId: "u1",
});

function changeClaims() {
  return readEmailVerificationToken(changeToken);
}

describe("email change phase", () => {
  it("keeps the current address as the loader truth", () => {
    expect(currentEmailChangePhase()).toEqual({ phase: "current" });
  });

  it("names the email intent's requested change with the new address", () => {
    expect(requestedEmailChange("new@example.com")).toEqual({
      phase: "change_requested",
      newEmail: "new@example.com",
    });
  });

  it("confirms a change with both addresses", () => {
    expect(confirmedEmailChange(changeClaims())).toEqual({
      phase: "confirmed",
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });
  });

  it("has no confirmed change for a sign-up claim", () => {
    const token = signVerificationToken({
      email: "ada@example.com",
      userId: "u1",
    });

    expect(confirmedEmailChange(readEmailVerificationToken(token))).toBeNull();
  });

  it("has no confirmed change without a readable claim", () => {
    expect(confirmedEmailChange(null)).toBeNull();
  });

  it("keeps the old address signing in until the change is confirmed", () => {
    // The account row is the loader truth and Better Auth moves the email
    // column only on this second redemption. The requested phase carries the
    // new address but does not claim the old one stopped working.
    expect(currentEmailChangePhase()).toEqual({ phase: "current" });
    expect(requestedEmailChange("new@example.com")).not.toHaveProperty(
      "previousEmail",
    );

    expect(confirmedEmailChange(changeClaims())).toEqual({
      phase: "confirmed",
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });
  });
});

describe("marking a changed address verified", () => {
  beforeEach(() => {
    mocks.updateUser.mockClear();
  });

  it("patches emailVerified and logs the named transition", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    await markAddressVerifiedAfterChange("u1");

    expect(mocks.updateUser).toHaveBeenCalledWith("u1", {
      emailVerified: true,
    });

    const entries = info.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        machine: "email-change",
        from: "change_requested",
        event: "address_confirmed",
        to: "confirmed",
        outcome: "applied",
      }),
    );
  });
});
