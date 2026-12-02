import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({
  sendTemplateEmail: vi.fn<(options: unknown) => Promise<void>>(async () => {}),
}));

vi.mock("../../app/lib/email/send-template.server", () => mail);

import {
  deliverPasswordResetEmail,
  deliverVerificationEmail,
  sendEmailChangedEmail,
  sendWelcomeEmail,
} from "../../app/lib/auth/email-events.server";
import { signVerificationToken } from "../helpers/verification-token";

const user = { id: "u1", name: "Ada", email: "ada@example.com" };

describe("auth emails", () => {
  beforeEach(() => {
    mail.sendTemplateEmail.mockClear();
    vi.stubEnv("NIGHTMAIL_API_KEY", "test-key");
    vi.stubEnv("NIGHTMAIL_FROM_EMAIL", "hello@example.com");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sends the plain confirmation for a sign-up token", async () => {
    const token = signVerificationToken({ email: user.email, userId: user.id });

    await deliverVerificationEmail({ user, token });

    expect(mail.sendTemplateEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: "verify-email",
        to: user.email,
        props: expect.objectContaining({
          verifyUrl: expect.stringContaining("/verify-email?token="),
        }),
      }),
    );
  });

  it("sends the new-address confirmation for a change token", async () => {
    const token = signVerificationToken({
      email: "old@example.com",
      updateTo: "new@example.com",
      requestType: "change-email-verification",
      userId: user.id,
    });

    await deliverVerificationEmail({ user, token });

    expect(mail.sendTemplateEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: "confirm-email-change",
        to: "new@example.com",
        props: expect.objectContaining({ newEmail: "new@example.com" }),
      }),
    );
  });

  it("skips every send when Nightmail is not configured", async () => {
    vi.unstubAllEnvs();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await sendWelcomeEmail(user);
    await deliverPasswordResetEmail({ user, token: "reset-token" });

    expect(mail.sendTemplateEmail).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it("points the reset link at the app's own route", async () => {
    await deliverPasswordResetEmail({ user, token: "reset-token" });

    expect(mail.sendTemplateEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: "password-reset",
        to: user.email,
        props: expect.objectContaining({
          resetUrl: expect.stringContaining(
            "/reset-password?token=reset-token",
          ),
        }),
      }),
    );
  });

  it("warns the previous inbox after an address change", async () => {
    await sendEmailChangedEmail({
      userId: user.id,
      name: user.name,
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });

    expect(mail.sendTemplateEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: "email-changed",
        to: "old@example.com",
        props: expect.objectContaining({ newEmail: "new@example.com" }),
      }),
    );
  });

  it("never fails account creation when the welcome send does", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mail.sendTemplateEmail.mockRejectedValueOnce(new Error("provider down"));

    await expect(sendWelcomeEmail(user)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });
});
