import { idempotencyKey } from "../email/idempotency.server";
import { sendTemplateEmail } from "../email/send-template.server";
import type { TemplateName, TemplateProps } from "../email/templates.server";
import { appLink } from "./urls";
import { readEmailVerificationToken } from "./verification-token.server";

/**
 * The auth emails, in one place so the config in auth.server reads as wiring
 * and the copy/URLs stay together.
 *
 * Until Nightmail has a verified domain it can only deliver to workspace
 * members. Local development and the test suite usually have no key at all,
 * so `emailEnabled` turns sending into a logged no-op instead of a failed
 * sign-up or reset. Password reset and verification are the exception when the
 * key exists: a failure there must reach the caller, because the visitor is
 * waiting for that link.
 */
type EmailRecipient = {
  id: string;
  name: string;
  email: string;
};

function emailEnabled(): boolean {
  return Boolean(
    process.env.NIGHTMAIL_API_KEY && process.env.NIGHTMAIL_FROM_EMAIL,
  );
}

function skipEmail(template: string, userId: string) {
  console.warn(
    JSON.stringify({
      scope: "auth",
      event: "email.skipped",
      template,
      userId,
      reason: "Nightmail is not configured",
    }),
  );
}

function displayName(name: string | null | undefined): string {
  const trimmed = name?.trim();
  return trimmed || "друг";
}

type SendOptions<T extends TemplateName> = {
  template: T;
  props: TemplateProps<T>;
  to: string;
  idempotencyKey?: string;
};

async function deliver<T extends TemplateName>(options: SendOptions<T>) {
  await sendTemplateEmail(options);
}

export async function sendWelcomeEmail(user: EmailRecipient) {
  if (!emailEnabled()) return skipEmail("welcome", user.id);

  try {
    await deliver({
      template: "welcome",
      props: {
        name: displayName(user.name),
        dashboardUrl: appLink("/dashboard"),
      },
      to: user.email,
      idempotencyKey: idempotencyKey("welcome", user.id),
    });
  } catch (error) {
    // A welcome note is a courtesy; never fail account creation over it.
    console.error("Welcome email failed", error);
  }
}

/**
 * The confirmation link for a new account or a new address. The two read very
 * differently — "finish setting up your account" is wrong for a visitor who
 * already has one — so the token's claims pick the template.
 */
export async function deliverVerificationEmail({
  user,
  token,
}: {
  user: EmailRecipient;
  token: string;
}) {
  const request = readEmailVerificationToken(token);
  const verifyUrl = appLink(`/verify-email?token=${encodeURIComponent(token)}`);

  if (request?.kind === "change-email") {
    if (!emailEnabled()) return skipEmail("confirm-email-change", user.id);

    await deliver({
      template: "confirm-email-change",
      props: {
        name: displayName(user.name),
        newEmail: request.newEmail,
        verifyUrl,
        expiresInMinutes: 60,
      },
      to: request.newEmail,
      idempotencyKey: idempotencyKey("verify", token),
    });
    return;
  }

  if (!emailEnabled()) return skipEmail("verify-email", user.id);

  await deliver({
    template: "verify-email",
    props: {
      name: displayName(user.name),
      verifyUrl,
      expiresInMinutes: 60,
    },
    to: user.email,
    idempotencyKey: idempotencyKey("verify", token),
  });
}

/**
 * Tell the *previous* address that it no longer signs in. Without this the
 * old inbox never learns the account moved, which is exactly the signal a
 * visitor needs when the change was not theirs. Keyed by the two addresses so
 * a reload of the confirmation page cannot send it twice.
 */
export async function sendEmailChangedEmail({
  userId,
  name,
  previousEmail,
  newEmail,
}: {
  userId: string;
  name?: string | null;
  previousEmail: string;
  newEmail: string;
}) {
  if (!emailEnabled()) return skipEmail("email-changed", userId);

  await deliver({
    template: "email-changed",
    props: {
      name: name?.trim() || undefined,
      newEmail,
      resetUrl: appLink("/forgot-password"),
    },
    to: previousEmail,
    idempotencyKey: idempotencyKey(
      "email-changed",
      `${previousEmail}:${newEmail}`,
    ),
  });
}

export async function deliverPasswordResetEmail({
  user,
  token,
}: {
  user: EmailRecipient;
  token: string;
}) {
  if (!emailEnabled()) return skipEmail("password-reset", user.id);

  await deliver({
    template: "password-reset",
    props: {
      name: displayName(user.name),
      resetUrl: appLink(`/reset-password?token=${encodeURIComponent(token)}`),
      expiresInMinutes: 30,
    },
    to: user.email,
    idempotencyKey: idempotencyKey("reset", token),
  });
}

export async function deliverPasswordChangedEmail(user: EmailRecipient) {
  if (!emailEnabled()) return skipEmail("password-changed", user.id);

  try {
    await deliver({
      template: "password-changed",
      props: {
        name: displayName(user.name),
        signInUrl: appLink("/login"),
        resetUrl: appLink("/forgot-password"),
      },
      to: user.email,
    });
  } catch (error) {
    // The password already changed; a failed notice must not undo that.
    console.error("Password-changed email failed", error);
  }
}
