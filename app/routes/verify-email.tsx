import { Button, Container, Paper, Stack, Text, Title } from "@mantine/core";
import { data, Link } from "react-router";

import type { Route } from "./+types/verify-email";
import { auth } from "../lib/auth/auth.server";
import { audit } from "../lib/auth/audit.server";
import { confirmedEmailChange } from "../lib/auth/email-change-phase";
import { markAddressVerifiedAfterChange } from "../lib/auth/email-verification.server";
import { SIGN_IN_PATH, SIGNED_IN_PATH } from "../lib/auth/paths";
import { logPhase } from "../lib/auth/phase-log.server";
import {
  authResponseHeaders,
  hasSessionCookie,
} from "../lib/auth/session-response.server";
import { sendVerificationFollowUps } from "../lib/auth/verification-follow-ups.server";
import { readEmailVerificationToken } from "../lib/auth/verification-token.server";
import {
  pendingEmailChangePhase,
  verificationLinkPhase,
} from "../lib/auth/verification-phase";

export function meta() {
  return [
    { title: "Подтверждение почты – Смета" },
    { name: "description", content: "Подтвердите адрес электронной почты" },
    { name: "robots", content: "noindex, follow" },
  ];
}

/** The one refusal payload: no address, and a 400 for every rejected link. */
function invalidLink() {
  return data(
    { status: "invalid" as const, via: "signup" as const, email: null },
    { status: 400 },
  );
}

/**
 * Email links land here. Keeping the route outside `_auth` matters: a signed-in
 * visitor changing their address must reach it, and the guest-only layout
 * would bounce them to the dashboard first.
 *
 * Verification is a GET because that is what mail clients can follow. The
 * token is short-lived. Better Auth creates a session only on the first
 * redemption, so a link preview (or a second click) can confirm the address
 * without signing the visitor in; the copy below reflects what happened.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const token = new URL(request.url).searchParams.get("token");

  if (!token) {
    logPhase(
      "verification",
      "link_opened",
      "link_redeemed",
      "invalid",
      "rejected",
      "missing_token",
    );
    return invalidLink();
  }

  // Claims only pick the copy and the follow-up email; Better Auth verifies
  // the signature and expiry below.
  const link = readEmailVerificationToken(token);
  const pending = pendingEmailChangePhase(link);

  // The change-of-address callback can send mail, and a provider rejection
  // would otherwise escape as a 500 that serialises the provider payload.
  const response = await auth.api
    .verifyEmail({
      query: { token },
      headers: request.headers,
      asResponse: true,
    })
    .catch((error: unknown) => {
      console.error("Email verification call failed", error);
      return null;
    });

  if (!response?.ok) {
    audit("email.verification-failed", { status: response?.status ?? 502 });
    logPhase(
      "verification",
      pending ? "change_email_pending" : "link_opened",
      "link_redeemed",
      "invalid",
      "rejected",
      "rejected",
    );
    return invalidLink();
  }

  audit("email.verified");

  const phase = verificationLinkPhase({
    token,
    claims: link,
    verify: "ok",
  });

  if (phase.phase !== "verified") {
    // A token Better Auth accepted is always a verified link; this is a guard
    // for the contract rather than a visitor state.
    logPhase(
      "verification",
      pending ? "change_email_pending" : "link_opened",
      "link_redeemed",
      phase.phase,
      "rejected",
    );
    return invalidLink();
  }

  // Confirming a changed address proves control of it, but Better Auth keeps
  // the account's previous `emailVerified` flag. The named transition patches
  // it; the claims never grant verification on their own. `pending` is the
  // same change claim `confirmed` just named, and carries the user id.
  if (confirmedEmailChange(link)?.phase === "confirmed" && pending) {
    await markAddressVerifiedAfterChange(pending.userId);
  }

  await sendVerificationFollowUps(link);

  // Auto-sign-in after verification writes a session cookie on this response.
  // A token for an address that is already confirmed still succeeds, but no
  // session is created then; do not claim one that does not exist. The flag is
  // only carried when true so the ordinary signed-out page stays unchanged.
  const issuedSession = hasSessionCookie(response);
  let signedIn = issuedSession;

  if (!signedIn) {
    try {
      signedIn = Boolean(
        await auth.api.getSession({ headers: request.headers }),
      );
    } catch {
      // Verification already succeeded; a failed lookup only changes the copy
      // from "you are signed in" to a sign-in prompt.
    }
  }

  logPhase(
    "verification",
    pending ? "change_email_pending" : "link_opened",
    "link_redeemed",
    phase.phase,
    "applied",
  );

  return data(
    {
      status: "verified" as const,
      via: phase.via,
      email: phase.email,
      ...(signedIn ? { signedIn: true as const } : {}),
    },
    { headers: authResponseHeaders(response) },
  );
}

/** The page's words for the outcome the loader proved. */
function verificationCopy(loaderData: Route.ComponentProps["loaderData"]) {
  if (loaderData.status !== "verified") {
    return {
      verified: false,
      copy: {
        title: "Не удалось подтвердить почту",
        body: "Ссылка недействительна или истекла. Войдите и запросите новое письмо для подтверждения на странице аккаунта.",
        action: "Вернуться ко входу",
        to: SIGN_IN_PATH,
      },
    };
  }

  const signedIn = "signedIn" in loaderData && loaderData.signedIn === true;

  if (loaderData.via === "change-email") {
    return {
      verified: true,
      copy: {
        title: "Адрес почты обновлён",
        body: `Теперь вы входите с адресом ${loaderData.email ?? "новый адрес"}.`,
        action: signedIn ? "Перейти в аккаунт" : "Вернуться ко входу",
        to: signedIn ? "/account" : SIGN_IN_PATH,
      },
    };
  }

  return {
    verified: true,
    copy: {
      title: "Почта подтверждена",
      body: signedIn
        ? "Адрес электронной почты подтверждён, вы вошли в аккаунт."
        : "Адрес электронной почты подтверждён. Войдите, чтобы продолжить.",
      action: signedIn ? "Перейти в панель управления" : "Вернуться ко входу",
      to: signedIn ? SIGNED_IN_PATH : SIGN_IN_PATH,
    },
  };
}

export default function VerifyEmail({ loaderData }: Route.ComponentProps) {
  const { verified, copy } = verificationCopy(loaderData);

  return (
    <Container size={420} py={{ base: "xl", sm: 80 }}>
      <Paper withBorder p="xl" radius="md">
        <Stack gap="md">
          <Title order={1} size="h3">
            {copy.title}
          </Title>
          <Text c="dimmed" size="sm">
            {copy.body}
          </Text>
          <Button
            component={Link}
            to={copy.to}
            fullWidth
            variant={verified ? "filled" : "default"}
          >
            {copy.action}
          </Button>
        </Stack>
      </Paper>
    </Container>
  );
}
