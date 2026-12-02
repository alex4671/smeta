import { redirect } from "react-router";

import { audit } from "./audit.server";
import { callAuthApi } from "./auth-error.server";
import { auth } from "./auth.server";
import { SIGN_IN_PATH, SIGNED_IN_PATH } from "./paths";
import { logPhase } from "./phase-log.server";
import {
  AUTH_RATE_LIMITS,
  clientIp,
  consumeRateLimit,
} from "./rate-limit.server";
import { authResponseHeaders } from "./session-response.server";
import { socialStartPhase, type SocialSignInPhase } from "./social-phase";
import { appLink } from "./urls";
import { isYandexEnabled } from "./yandex-config.server";

const START_FALLBACK =
  "Не удалось начать вход через Яндекс. Попробуйте ещё раз.";

function logStart(phase: SocialSignInPhase): void {
  const reason =
    phase.phase === "rate_limited"
      ? "rate_limited"
      : phase.phase === "unconfigured"
        ? "not_configured"
        : phase.phase === "provider_error"
          ? "provider_error"
          : undefined;

  logPhase(
    "social-sign-in",
    "idle",
    "sign_in_started",
    phase.phase,
    phase.phase === "started" ? "applied" : "rejected",
    reason,
  );
}

/**
 * Begin the Yandex OAuth dance.
 *
 * Better Auth mints the state and writes its signed state cookie on the API
 * response. The redirect to Yandex therefore has to carry those Set-Cookie
 * headers, exactly as the credential flows carry the session cookie. The
 * provider then returns to the mounted callback route, which owns the rest.
 */
export async function startYandexSignIn(request: Request): Promise<Response> {
  const ip = clientIp(request);
  const limit = consumeRateLimit(
    `oauth-start:ip:${ip}`,
    AUTH_RATE_LIMITS.oauthStartByIp,
  );

  if (!limit.allowed) {
    logStart(
      socialStartPhase({
        configured: true,
        rateLimited: true,
        callFailed: false,
        providerUrl: null,
      }),
    );
    audit("sign-in.oauth-rate-limited", { ip, provider: "yandex" });
    return redirect(`${SIGN_IN_PATH}?oauth=rate-limited`);
  }

  const call = await callAuthApi(
    () =>
      auth.api.signInSocial({
        body: {
          provider: "yandex",
          callbackURL: appLink(SIGNED_IN_PATH),
          newUserCallbackURL: appLink(SIGNED_IN_PATH),
          errorCallbackURL: appLink(`${SIGN_IN_PATH}?oauth=error`),
          // The app owns the redirect so it can copy the state cookie.
          disableRedirect: true,
        },
        headers: request.headers,
        asResponse: true,
      }),
    START_FALLBACK,
  );

  const payload = call.ok
    ? ((await call.response
        .clone()
        .json()
        .catch(() => null)) as { url?: string } | null)
    : null;
  const providerUrl =
    typeof payload?.url === "string" && payload.url ? payload.url : null;

  // A successful start is always a start. The deployment switch only
  // classifies a failed one: without credentials a failure is "unconfigured"
  // rather than a transient provider error, even though both keep the
  // login page's existing ?oauth=unavailable output.
  const phase = providerUrl
    ? socialStartPhase({
        configured: true,
        rateLimited: false,
        callFailed: false,
        providerUrl,
      })
    : socialStartPhase({
        configured: isYandexEnabled,
        rateLimited: false,
        callFailed: true,
        providerUrl: null,
      });

  logStart(phase);

  if (phase.phase === "started" && call.ok) {
    audit("sign-in.oauth-started", { ip, provider: "yandex" });
    return redirect(phase.providerUrl, {
      headers: authResponseHeaders(call.response),
    });
  }

  audit("sign-in.oauth-failed", {
    ip,
    provider: "yandex",
    status: call.ok ? call.response.status : call.failure.status,
  });
  return redirect(`${SIGN_IN_PATH}?oauth=unavailable`);
}
