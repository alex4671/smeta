import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { i18n, locales } from "@better-auth/i18n";
import { betterAuth } from "better-auth";
import {
  genericOAuth,
  yandex,
  type GenericOAuthConfig,
} from "better-auth/plugins/generic-oauth";

import { db } from "../db/db.server";
import * as schema from "../db/schema";
import {
  deliverPasswordChangedEmail,
  deliverPasswordResetEmail,
  deliverVerificationEmail,
} from "./email-events.server";
import { SIGN_IN_PATH } from "./paths";
import { appLink, appUrl } from "./urls";
import { emailVerificationRequired } from "./verification-policy.server";
import {
  isYandexHalfConfigured,
  yandexCredentials,
} from "./yandex-config.server";

const isProduction = process.env.NODE_ENV === "production";
const baseURL =
  process.env.BETTER_AUTH_URL?.trim() || (isProduction ? "" : appUrl());
const secret = process.env.BETTER_AUTH_SECRET;

if (!baseURL) {
  throw new Error("BETTER_AUTH_URL must be set in production.");
}

if (isProduction && !secret) {
  throw new Error("BETTER_AUTH_SECRET must be set in production.");
}

if (isProduction) {
  // A loopback baseURL boots, then mails links that open the wrong machine
  // (and therefore the wrong database), which looks like a token that expired
  // the moment it was sent.
  try {
    const host = new URL(baseURL).hostname;
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") {
      console.warn(
        "BETTER_AUTH_URL points at a loopback host in production: verification and reset links will open the wrong app.",
      );
    }
  } catch {
    // Better Auth rejects a malformed URL; do not preempt its error.
  }
}

if (
  isProduction &&
  (!process.env.NIGHTMAIL_API_KEY || !process.env.NIGHTMAIL_FROM_EMAIL)
) {
  console.warn(
    "Nightmail is not configured: verification, reset and welcome emails will not be delivered.",
  );
}

if (isProduction && isYandexHalfConfigured) {
  console.warn(
    "Yandex OAuth is half-configured: set both YANDEX_CLIENT_ID and YANDEX_CLIENT_SECRET.",
  );
}

/**
 * Extra origins allowed to call auth endpoints: staging hosts, preview
 * deployments, or a separate frontend. The app's own baseURL is always
 * trusted.
 */
const trustedOrigins = process.env.AUTH_TRUSTED_ORIGINS?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/**
 * Yandex does not expose an `email_verified` claim, so Better Auth's provider
 * helper defaults the address to unverified. The address it returns is the one
 * tied to a Yandex account that has already verified it, so treat it as
 * verified instead of asking for a second confirmation.
 */
function yandexProvider(
  clientId: string,
  clientSecret: string,
): GenericOAuthConfig {
  return {
    ...yandex({ clientId, clientSecret }),
    mapProfileToUser: () => ({ emailVerified: true }),
  };
}

/**
 * Better Auth's own error copy goes through its i18n plugin. The interface is
 * Russian-only, so the locale is fixed rather than detected: a browser sending
 * Accept-Language: en must still read a Russian sentence.
 */
const plugins = [
  i18n({
    translations: { ru: locales.ru },
    defaultLocale: "ru",
    detection: ["callback"],
    getLocale: () => "ru",
  }),
  ...(yandexCredentials
    ? [
        genericOAuth({
          config: [
            yandexProvider(
              yandexCredentials.clientId,
              yandexCredentials.clientSecret,
            ),
          ],
        }),
      ]
    : []),
];

export const auth = betterAuth({
  baseURL,
  ...(secret ? { secret } : {}),
  database: drizzleAdapter(db, { provider: "sqlite", schema }),
  ...(trustedOrigins?.length ? { trustedOrigins } : {}),
  plugins,
  ...(yandexCredentials
    ? {
        account: {
          accountLinking: {
            // Let a local account that has already verified the same address
            // link its Yandex identity on first sign-in. Better Auth still
            // requires the local address to be verified.
            trustedProviders: ["yandex"],
          },
        },
      }
    : {}),
  onAPIError: {
    // Only the callback route is mounted, so failures go back to the login
    // page instead of Better Auth's default /api/auth/error page.
    errorURL: appLink(`${SIGN_IN_PATH}?oauth=error`),
  },
  emailAndPassword: {
    enabled: true,
    // Match the bounds the routes enforce, so a direct API call cannot skip
    // the password policy.
    minPasswordLength: 8,
    maxPasswordLength: 128,
    autoSignIn: true,
    // Where a deployment opts in, a sign-up returns no session: the visitor
    // confirms the address first, then signs in.
    requireEmailVerification: emailVerificationRequired,
    // The email template says 30 minutes; keep the token in step with it.
    resetPasswordTokenExpiresIn: 30 * 60,
    // A stolen session must not survive an account recovery.
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, token }) => {
      // Ignore Better Auth's URL: it points at the unmounted /api/auth handler.
      // The app owns /reset-password and consumes the token there.
      await deliverPasswordResetEmail({ user, token });
    },
    onPasswordReset: async ({ user }) => {
      await deliverPasswordChangedEmail(user);
    },
  },
  emailVerification: {
    // Same reason as reset: the link must point at an app route, not the
    // Better Auth handler that is not mounted.
    sendVerificationEmail: async ({ user, token }) => {
      await deliverVerificationEmail({ user, token });
    },
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60,
  },
  user: {
    changeEmail: {
      // One step: the new address receives a verification link, and clicking
      // it is what proves control of the address before the change applies.
      enabled: true,
    },
    deleteUser: {
      enabled: true,
    },
  },
  session: {
    // Explicit rather than implicit: 7 days is the window a visitor can stay
    // signed in without signing in again.
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  advanced: {
    // A stable prefix keeps this app's cookies distinguishable from anything
    // else on a shared parent domain, and makes the session cookie name
    // predictable in tests and proxy rules.
    cookiePrefix: "starter",
    // Secure cookies in production; plain HTTP is only for local development.
    useSecureCookies: isProduction,
  },
  rateLimit: {
    // The table is in place so Better Auth's own handler has shared storage.
    // The app-level limiter still runs in memory under the single-writer
    // decision recorded in docs/adr/0001-sqlite-single-writer.md.
    enabled: true,
    storage: "database",
    modelName: "rateLimit",
    window: 60,
    max: 100,
  },
});

/** Session and user types inferred from the Better Auth config. */
export type Session = typeof auth.$Infer.Session;
