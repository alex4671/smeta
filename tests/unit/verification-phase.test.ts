import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { readEmailVerificationToken } from "../../app/lib/auth/verification-token.server";
import {
  accountVerificationPhase,
  pendingEmailChangePhase,
  verificationLinkPhase,
} from "../../app/lib/auth/verification-phase";
import { signVerificationToken } from "../helpers/verification-token";

describe("account verification phase", () => {
  const cases: Array<{
    name: string;
    user: { emailVerified: boolean } | null;
    verificationRequired: boolean;
    phase: string;
  }> = [
    {
      name: "a missing user in the optional deployment",
      user: null,
      verificationRequired: false,
      phase: "unverified_optional",
    },
    {
      name: "a missing user when verification is required",
      user: null,
      verificationRequired: true,
      phase: "unverified_required",
    },
    {
      name: "a confirmed account",
      user: { emailVerified: true },
      verificationRequired: false,
      phase: "verified",
    },
    {
      name: "a confirmed account under the required flag",
      user: { emailVerified: true },
      verificationRequired: true,
      phase: "verified",
    },
    {
      name: "an unconfirmed account in the optional deployment",
      user: { emailVerified: false },
      verificationRequired: false,
      phase: "unverified_optional",
    },
    {
      name: "an unconfirmed account when verification is required",
      user: { emailVerified: false },
      verificationRequired: true,
      phase: "unverified_required",
    },
  ];

  for (const entry of cases) {
    it("names " + entry.name, () => {
      expect(
        accountVerificationPhase(entry.user, {
          verificationRequired: entry.verificationRequired,
        }),
      ).toBe(entry.phase);
    });
  }

  it("always returns a member of the phase union", () => {
    fc.assert(
      fc.property(
        fc.option(fc.boolean(), { nil: null }),
        fc.boolean(),
        (emailVerified, verificationRequired) => {
          const phase = accountVerificationPhase(
            emailVerified === null ? null : { emailVerified },
            { verificationRequired },
          );

          expect([
            "verified",
            "unverified_optional",
            "unverified_required",
          ]).toContain(phase);
          expect(phase === "verified").toBe(emailVerified === true);
        },
      ),
    );
  });
});

describe("verification link phase", () => {
  const signupToken = signVerificationToken({
    email: "ada@example.com",
    userId: "u1",
  });
  const changeToken = signVerificationToken({
    email: "old@example.com",
    updateTo: "new@example.com",
    requestType: "change-email-verification",
    userId: "u1",
  });
  const confirmationToken = signVerificationToken({
    email: "old@example.com",
    updateTo: "new@example.com",
    requestType: "change-email-confirmation",
    userId: "u1",
  });

  it("rejects a link without a token before any claim is read", () => {
    expect(
      verificationLinkPhase({
        token: null,
        claims: readEmailVerificationToken(changeToken),
        verify: "ok",
      }),
    ).toEqual({ phase: "invalid", reason: "missing-token" });
  });

  it("names a rejected or expired redemption invalid", () => {
    expect(
      verificationLinkPhase({
        token: signupToken,
        claims: readEmailVerificationToken(signupToken),
        verify: "rejected",
      }),
    ).toEqual({ phase: "invalid", reason: "rejected" });
  });

  it("confirms a sign-up address with the claim's email", () => {
    expect(
      verificationLinkPhase({
        token: signupToken,
        claims: readEmailVerificationToken(signupToken),
        verify: "ok",
      }),
    ).toEqual({
      phase: "verified",
      via: "signup",
      email: "ada@example.com",
    });
  });

  it("confirms a changed address with the new email", () => {
    expect(
      verificationLinkPhase({
        token: changeToken,
        claims: readEmailVerificationToken(changeToken),
        verify: "ok",
      }),
    ).toEqual({
      phase: "verified",
      via: "change-email",
      email: "new@example.com",
    });
  });

  it("keeps the change confirmation step classified as a sign-up", () => {
    const confirmationClaims = readEmailVerificationToken(confirmationToken);

    expect(confirmationClaims?.kind).toBe("signup");
    expect(
      verificationLinkPhase({
        token: confirmationToken,
        claims: confirmationClaims,
        verify: "ok",
      }),
    ).toEqual({
      phase: "verified",
      via: "signup",
      email: "old@example.com",
    });
  });

  it("confirms an unreadable token without an email", () => {
    expect(
      verificationLinkPhase({
        token: "not-a-token",
        claims: null,
        verify: "ok",
      }),
    ).toEqual({ phase: "verified", via: "signup", email: null });
  });

  it("never lets a change claim grant a verification Better Auth refused", () => {
    const phase = verificationLinkPhase({
      token: changeToken,
      claims: readEmailVerificationToken(changeToken),
      verify: "rejected",
    });

    expect(phase.phase).toBe("invalid");
    expect(phase).not.toHaveProperty("via", "change-email");
  });

  it("renders a repeated successful redemption the same way", () => {
    const input = {
      token: signupToken,
      claims: readEmailVerificationToken(signupToken),
      verify: "ok" as const,
    };

    expect(verificationLinkPhase(input)).toEqual(verificationLinkPhase(input));
  });

  it("never confirms a missing token, whatever the claims say", () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (hasClaims, redeemed) => {
        const phase = verificationLinkPhase({
          token: null,
          claims: hasClaims ? readEmailVerificationToken(changeToken) : null,
          verify: redeemed ? "ok" : "rejected",
        });

        expect(phase).toEqual({
          phase: "invalid",
          reason: "missing-token",
        });
      }),
    );
  });
});

describe("pending email change phase", () => {
  it("names a readable change claim before redemption", () => {
    const token = signVerificationToken({
      email: "old@example.com",
      updateTo: "new@example.com",
      requestType: "change-email-verification",
      userId: "u1",
    });

    expect(pendingEmailChangePhase(readEmailVerificationToken(token))).toEqual({
      phase: "change_email_pending",
      userId: "u1",
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });
  });

  it("has no pending change for a sign-up claim", () => {
    const token = signVerificationToken({
      email: "ada@example.com",
      userId: "u1",
    });

    expect(
      pendingEmailChangePhase(readEmailVerificationToken(token)),
    ).toBeNull();
  });

  it("has no pending change without a readable claim", () => {
    expect(pendingEmailChangePhase(null)).toBeNull();
  });
});
