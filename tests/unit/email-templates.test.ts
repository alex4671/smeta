import { describe, expect, it } from "vitest";

import { renderTemplate } from "../../app/lib/email/templates.server";

/**
 * The templates are only ever reached through the mailer, so a broken render
 * would otherwise surface first in a visitor's inbox (or as a failed send).
 */
describe("email templates", () => {
  it("renders the confirmation for a new address", async () => {
    const rendered = await renderTemplate("confirm-email-change", {
      name: "Ada",
      newEmail: "new@example.com",
      verifyUrl: "http://localhost/verify-email?token=abc",
      expiresInMinutes: 60,
    });

    expect(rendered.subject).toBe(
      "Подтверждение нового адреса электронной почты",
    );
    expect(rendered.text).toContain("new@example.com");
    expect(rendered.text).toContain(
      "Текущий адрес продолжит работать до подтверждения",
    );
    expect(rendered.html).toContain("http://localhost/verify-email?token=abc");
  });

  it("renders the notice to the previous address without a name", async () => {
    const rendered = await renderTemplate("email-changed", {
      newEmail: "new@example.com",
      resetUrl: "http://localhost/forgot-password",
    });

    expect(rendered.subject).toBe("Адрес электронной почты изменён");
    expect(rendered.text).toContain("new@example.com");
    expect(rendered.text).not.toContain("Hi undefined");
  });

  it("renders the plain verification mail", async () => {
    const rendered = await renderTemplate("verify-email", {
      name: "Ada",
      verifyUrl: "http://localhost/verify-email?token=abc",
    });

    expect(rendered.subject).toBe("Подтверждение адреса электронной почты");
    expect(rendered.text).toContain("чтобы завершить настройку аккаунта");
  });
});
