import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rows: [] as unknown[] }));

const mail = vi.hoisted(() => ({
  sendWelcomeEmail: vi.fn<() => Promise<void>>(async () => {}),
  sendEmailChangedEmail: vi.fn<() => Promise<void>>(async () => {}),
}));

vi.mock("../../app/lib/db/db.server", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => state.rows,
        }),
      }),
    }),
  },
}));

vi.mock("../../app/lib/auth/email-events.server", () => mail);

import { sendVerificationFollowUps } from "../../app/lib/auth/verification-follow-ups.server";

const user = { id: "u1", name: "Ada", email: "ada@example.com" };

describe("sendVerificationFollowUps", () => {
  beforeEach(() => {
    state.rows = [];
    mail.sendWelcomeEmail.mockClear();
    mail.sendEmailChangedEmail.mockClear();
  });

  it("welcomes a newly confirmed account", async () => {
    state.rows = [user];

    await sendVerificationFollowUps({
      kind: "signup",
      userId: "u1",
      email: "ada@example.com",
    });

    expect(mail.sendWelcomeEmail).toHaveBeenCalledWith(user);
    expect(mail.sendEmailChangedEmail).not.toHaveBeenCalled();
  });

  it("warns the previous inbox after an address change", async () => {
    state.rows = [user];

    await sendVerificationFollowUps({
      kind: "change-email",
      userId: "u1",
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });

    expect(mail.sendEmailChangedEmail).toHaveBeenCalledWith({
      userId: "u1",
      name: "Ada",
      previousEmail: "old@example.com",
      newEmail: "new@example.com",
    });
    expect(mail.sendWelcomeEmail).not.toHaveBeenCalled();
  });

  it("never fails the confirmation page when mail does", async () => {
    state.rows = [user];
    vi.spyOn(console, "error").mockImplementation(() => {});
    mail.sendWelcomeEmail.mockRejectedValueOnce(new Error("provider down"));

    await expect(
      sendVerificationFollowUps({
        kind: "signup",
        userId: "u1",
        email: "ada@example.com",
      }),
    ).resolves.toBeUndefined();
  });

  it("does nothing without a readable token", async () => {
    await sendVerificationFollowUps(null);

    expect(mail.sendWelcomeEmail).not.toHaveBeenCalled();
    expect(mail.sendEmailChangedEmail).not.toHaveBeenCalled();
  });
});
