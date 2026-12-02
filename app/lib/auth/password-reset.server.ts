import { eq } from "drizzle-orm";

import { db } from "../db/db.server";
import * as schema from "../db/schema";
import { auth } from "./auth.server";
import { callAuthApi } from "./auth-error.server";
import { audit } from "./audit.server";
import { passwordIssue } from "./password-policy";
import { logPhase } from "./phase-log.server";
import {
  AUTH_RATE_LIMITS,
  clientIp,
  consumeRateLimit,
  rateLimitMessage,
} from "./rate-limit.server";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVALID_LINK =
  "Ссылка для сброса недействительна или истекла. Запросите новую.";
const GENERIC_REQUEST_ERROR =
  "Сейчас не удалось отправить письмо для сброса. Попробуйте позже.";
const GENERIC_RESET_ERROR =
  "Сейчас не удалось сбросить пароль. Попробуйте позже.";

/**
 * Better Auth stores a reset token as `verification.identifier`. Keep the
 * prefix in one place: it is a Better Auth internal, not an app convention,
 * and the read-only link check must look up exactly what the auth layer wrote.
 */
export const RESET_TOKEN_PREFIX = "reset-password:";

export type PasswordResetPhase =
  | { phase: "requested" }
  | { phase: "link_opened"; expiresAt: Date }
  | { phase: "submitted" }
  | { phase: "succeeded" }
  | {
      phase: "invalid";
      reason: "missing-token" | "unknown-token" | "expired-token";
    };

export type ResetLinkCheck =
  | { phase: "link_opened"; expiresAt: Date }
  | {
      phase: "invalid";
      reason: "missing-token" | "unknown-token" | "expired-token";
    };

export type ForgotPasswordActionData = {
  ok?: true;
  error?: string;
  email: string;
};

export type ResetPasswordActionData = {
  ok?: true;
  error?: string;
  /**
   * The submit path names the invalid-link outcome instead of making the route
   * compare the user-facing copy. Better Auth reports an unknown and an
   * expired token with the same code, so one reason covers both.
   */
  reason?: "invalid-link";
  fieldErrors?: {
    password?: string;
    confirmPassword?: string;
  };
};

export type ActionResult<T> = {
  data: T;
  status: number;
};

function formString(
  formData: FormData,
  name: string,
  { trim = true }: { trim?: boolean } = {},
): string {
  const value = formData.get(name);

  if (typeof value !== "string") return "";

  return trim ? value.trim() : value;
}

/**
 * Read-only check of the token on the reset page.
 *
 * The row is the same one Better Auth's submit endpoint consumes, so a live
 * row means the form can succeed. Reading it here never consumes it: the
 * token stays single-use because only the submit path redeems it.
 */
export async function checkResetToken(
  token: string | null,
  now: Date = new Date(),
): Promise<ResetLinkCheck> {
  if (!token) {
    logPhase(
      "password-reset",
      "requested",
      "link_invalid",
      "invalid",
      "rejected",
      "missing-token",
    );
    return { phase: "invalid", reason: "missing-token" };
  }

  const [row] = await db
    .select({ expiresAt: schema.verification.expiresAt })
    .from(schema.verification)
    .where(eq(schema.verification.identifier, RESET_TOKEN_PREFIX + token))
    .limit(1);

  if (!row) {
    logPhase(
      "password-reset",
      "requested",
      "link_invalid",
      "invalid",
      "rejected",
      "unknown-token",
    );
    return { phase: "invalid", reason: "unknown-token" };
  }

  if (row.expiresAt.getTime() <= now.getTime()) {
    logPhase(
      "password-reset",
      "requested",
      "link_invalid",
      "invalid",
      "rejected",
      "expired-token",
    );
    return { phase: "invalid", reason: "expired-token" };
  }

  logPhase(
    "password-reset",
    "requested",
    "link_opened",
    "link_opened",
    "applied",
  );

  return { phase: "link_opened", expiresAt: row.expiresAt };
}

/**
 * The phase a submit result belongs to. `submitted` is the validated form
 * that did not finish; `invalid` is the submit-side counterpart of the
 * read-only link check. Better Auth cannot tell an unknown token from an
 * expired or already-consumed one, so a rejected link reads unknown-token.
 */
export function resetSubmitPhase(
  data: ResetPasswordActionData,
): PasswordResetPhase {
  if (data.ok) return { phase: "succeeded" };
  if (data.reason === "invalid-link") {
    return { phase: "invalid", reason: "unknown-token" };
  }
  return { phase: "submitted" };
}

/**
 * The phase a request result belongs to. `requested` is its only success
 * state; a refused request (invalid address, rate limit or provider failure)
 * names no phase, because nothing was requested and the form keeps its own
 * error copy.
 *
 * The flow's return value keeps the exact known/unknown-address response its
 * tests pin, so the route names this phase from the same data instead of the
 * response gaining a field.
 */
export function requestPasswordResetPhase(
  data: ForgotPasswordActionData,
): PasswordResetPhase | null {
  return data.ok ? { phase: "requested" } : null;
}

/**
 * Start account recovery. The response is intentionally identical for a known
 * and an unknown address: Better Auth already answers both with the same
 * message, and this flow must not become an account-existence oracle.
 */
export async function requestPasswordReset(
  request: Request,
  formData: FormData,
): Promise<ActionResult<ForgotPasswordActionData>> {
  const email = formString(formData, "email");

  if (!EMAIL_PATTERN.test(email)) {
    logPhase(
      "password-reset",
      "idle",
      "requested",
      "idle",
      "rejected",
      "invalid-email",
    );
    return {
      data: { error: "Укажите корректный адрес электронной почты.", email },
      status: 400,
    };
  }

  const ip = clientIp(request);
  const ipLimit = consumeRateLimit(
    "reset-request:ip:" + ip,
    AUTH_RATE_LIMITS.resetRequestByIp,
  );

  if (!ipLimit.allowed) {
    audit("password-reset.rate-limited", { ip, scope: "ip" });
    logPhase(
      "password-reset",
      "idle",
      "requested",
      "idle",
      "rejected",
      "rate-limited",
    );
    return { data: { error: rateLimitMessage(ipLimit), email }, status: 429 };
  }

  const emailLimit = consumeRateLimit(
    "reset-request:email:" + email.toLowerCase(),
    AUTH_RATE_LIMITS.resetRequestByEmail,
  );

  if (!emailLimit.allowed) {
    audit("password-reset.rate-limited", { ip, scope: "email" });
    logPhase(
      "password-reset",
      "idle",
      "requested",
      "idle",
      "rejected",
      "rate-limited",
    );
    return {
      data: { error: rateLimitMessage(emailLimit), email },
      status: 429,
    };
  }

  // A mail-provider rejection escapes Better Auth's callback; the visitor
  // gets the same generic answer as a bad response instead of an error page.
  const call = await callAuthApi(
    () =>
      auth.api.requestPasswordReset({
        body: { email },
        headers: request.headers,
        asResponse: true,
      }),
    GENERIC_REQUEST_ERROR,
  );

  if (!call.ok) {
    audit("password-reset.failed", { ip, status: call.failure.status });
    logPhase(
      "password-reset",
      "idle",
      "requested",
      "idle",
      "rejected",
      "provider-error",
    );
    return { data: { error: GENERIC_REQUEST_ERROR, email }, status: 502 };
  }

  audit("password-reset.requested", { ip, email });
  logPhase("password-reset", "idle", "requested", "requested", "applied");

  return { data: { ok: true, email }, status: 200 };
}

/**
 * Finish recovery with the token from the email. The token is consumed by
 * Better Auth; `revokeSessionsOnPasswordReset` (see auth.server) signs every
 * other session out at the same time.
 */
export async function resetPassword(
  request: Request,
  formData: FormData,
): Promise<ActionResult<ResetPasswordActionData>> {
  const token = formString(formData, "token");
  const password = formString(formData, "password", { trim: false });
  const confirmPassword = formString(formData, "confirmPassword", {
    trim: false,
  });

  if (!token) {
    logPhase(
      "password-reset",
      "link_opened",
      "link_invalid",
      "invalid",
      "rejected",
      "missing-token",
    );
    return {
      data: { error: INVALID_LINK, reason: "invalid-link" },
      status: 400,
    };
  }

  const issue = passwordIssue(password);

  if (issue) {
    logPhase(
      "password-reset",
      "link_opened",
      "submitted",
      "submitted",
      "rejected",
      "password-policy",
    );
    return {
      data: { error: issue, fieldErrors: { password: issue } },
      status: 400,
    };
  }

  if (password !== confirmPassword) {
    logPhase(
      "password-reset",
      "link_opened",
      "submitted",
      "submitted",
      "rejected",
      "password-mismatch",
    );
    return {
      data: {
        error: "Пароли не совпадают.",
        fieldErrors: { confirmPassword: "Пароли не совпадают." },
      },
      status: 400,
    };
  }

  const ip = clientIp(request);
  const limit = consumeRateLimit(
    "reset-submit:ip:" + ip,
    AUTH_RATE_LIMITS.resetSubmitByIp,
  );

  if (!limit.allowed) {
    audit("password-reset.rate-limited", { ip, scope: "submit" });
    logPhase(
      "password-reset",
      "link_opened",
      "submitted",
      "submitted",
      "rejected",
      "rate-limited",
    );
    return { data: { error: rateLimitMessage(limit) }, status: 429 };
  }

  logPhase(
    "password-reset",
    "link_opened",
    "submitted",
    "submitted",
    "applied",
  );

  const call = await callAuthApi(
    () =>
      auth.api.resetPassword({
        body: { newPassword: password, token },
        headers: request.headers,
        asResponse: true,
      }),
    GENERIC_RESET_ERROR,
  );

  if (!call.ok) {
    const failure = call.failure;
    audit("password-reset.failed", {
      ip,
      status: failure.status,
      code: failure.code,
    });

    // Better Auth reports an expired or unknown token as a 400; naming the
    // link tells the visitor to request a new one instead of reusing this one.
    if (failure.code === "INVALID_TOKEN" || failure.code === "TOKEN_EXPIRED") {
      logPhase(
        "password-reset",
        "submitted",
        "link_invalid",
        "invalid",
        "rejected",
        "invalid-link",
      );
      return {
        data: { error: INVALID_LINK, reason: "invalid-link" },
        status: 400,
      };
    }

    logPhase(
      "password-reset",
      "submitted",
      "submitted",
      "submitted",
      "rejected",
      "provider-error",
    );
    return {
      data: { error: GENERIC_RESET_ERROR },
      status: failure.status >= 500 ? 502 : 400,
    };
  }

  audit("password-reset.succeeded", { ip });
  logPhase("password-reset", "submitted", "succeeded", "succeeded", "applied");

  return { data: { ok: true }, status: 200 };
}
