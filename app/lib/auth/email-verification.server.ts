import { auth } from "./auth.server";
import { audit } from "./audit.server";
import { callAuthApi } from "./auth-error.server";
import { logPhase } from "./phase-log.server";
import {
  AUTH_RATE_LIMITS,
  clientIp,
  consumeRateLimit,
  rateLimitMessage,
  rateLimitOutcome,
} from "./rate-limit.server";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENERIC_ERROR =
  "Сейчас не удалось отправить письмо для подтверждения. Попробуйте позже.";

export type ResendVerificationActionData = {
  ok?: true;
  error?: string;
  email: string;
};

export type ResendVerificationResult = {
  data: ResendVerificationActionData;
  status: number;
};

function formString(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * The resend sub-flow's named states.
 *
 *   idle            no resend submitted; the route's initial state
 *   invalid_email   the address failed the shape check; nothing was sent
 *   rate_limited    the IP or the address bucket refused the attempt
 *   sent            Better Auth accepted the send (the answer is generic)
 *   delivery_failed the provider rejected the send; the copy stays generic
 *
 * This used to be inferred from an `ok`/ `error` pair. The phase says which
 * of the two happened, and the route renders the same notices from it.
 */
export type ResendVerificationPhase =
  | { phase: "idle" }
  | { phase: "invalid_email"; error: string }
  | { phase: "rate_limited"; error: string }
  | { phase: "sent" }
  | { phase: "delivery_failed"; error: string };

export type ResendVerificationRun = {
  phase: ResendVerificationPhase;
  result: ResendVerificationResult;
};

export async function runResendVerification(
  request: Request,
  formData: FormData,
): Promise<ResendVerificationRun> {
  const run = await resendVerificationTransition(request, formData);

  logPhase(
    "resend-verification",
    "idle",
    "submitted",
    run.phase.phase,
    run.phase.phase === "sent" ? "applied" : "rejected",
  );

  return run;
}

async function resendVerificationTransition(
  request: Request,
  formData: FormData,
): Promise<ResendVerificationRun> {
  const email = formString(formData, "email");

  if (!EMAIL_PATTERN.test(email)) {
    return {
      phase: {
        phase: "invalid_email",
        error: "Укажите корректный адрес электронной почты.",
      },
      result: {
        data: { error: "Укажите корректный адрес электронной почты.", email },
        status: 400,
      },
    };
  }

  const ip = clientIp(request);
  const ipLimit = consumeRateLimit(
    "resend-verification:ip:" + ip,
    AUTH_RATE_LIMITS.resendVerificationByIp,
  );

  if (rateLimitOutcome(ipLimit).phase === "blocked") {
    audit("email.verification-resend-rate-limited", { ip, scope: "ip" });
    const error = rateLimitMessage(ipLimit);

    return {
      phase: { phase: "rate_limited", error },
      result: { data: { error, email }, status: 429 },
    };
  }

  const emailLimit = consumeRateLimit(
    "resend-verification:email:" + email.toLowerCase(),
    AUTH_RATE_LIMITS.resendVerificationByEmail,
  );

  if (rateLimitOutcome(emailLimit).phase === "blocked") {
    audit("email.verification-resend-rate-limited", { ip, scope: "email" });
    const error = rateLimitMessage(emailLimit);

    return {
      phase: { phase: "rate_limited", error },
      result: { data: { error, email }, status: 429 },
    };
  }

  // The provider is the one thing here that fails unpredictably: it can
  // reject a bounced address outright, and Better Auth's send callback lets
  // that rejection escape. Map it to the same generic answer either way.
  const call = await callAuthApi(
    () =>
      auth.api.sendVerificationEmail({
        body: { email, callbackURL: "/dashboard" },
        headers: request.headers,
        asResponse: true,
      }),
    GENERIC_ERROR,
  );

  if (!call.ok) {
    audit("email.verification-resent", { ip, email, ok: false });

    return {
      phase: { phase: "delivery_failed", error: GENERIC_ERROR },
      result: { data: { error: GENERIC_ERROR, email }, status: 502 },
    };
  }

  audit("email.verification-resent", { ip, email, ok: true });

  return {
    phase: { phase: "sent" },
    result: { data: { ok: true, email }, status: 200 },
  };
}

/**
 * The legacy entry point the existing tests drive. It is the phase run's
 * result, so the two cannot drift.
 */
export async function resendVerification(
  request: Request,
  formData: FormData,
): Promise<ResendVerificationResult> {
  return (await runResendVerification(request, formData)).result;
}
/**
 * The verified patch after an email change.
 *
 * Confirming a changed address proves control of it, but Better Auth keeps the
 * account's previous `emailVerified` flag. Without this an unverified account
 * would stay unverified after it had just confirmed its new address. The
 * optional context chain keeps the unit seam (a partial `{ auth: { api } }`
 * mock, where `$context` is absent) working.
 */
export async function markAddressVerifiedAfterChange(
  userId: string,
): Promise<void> {
  const context = await auth.$context;

  await context?.internalAdapter.updateUser(userId, { emailVerified: true });

  logPhase(
    "email-change",
    "change_requested",
    "address_confirmed",
    "confirmed",
    "applied",
  );
}
