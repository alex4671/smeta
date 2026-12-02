/**
 * The app boundary of Yandex sign-in.
 *
 * Better Auth owns the state cookie, the provider exchange and account
 * linking. The app only needs to name what happened so the login page can
 * choose copy and so a start can be logged without leaking a provider payload.
 *
 * `success` exists in the union for completeness: the mounted callback returns
 * Better Auth's handler untouched, so a successful callback is never observed
 * in app code. It is a post-condition, not a render state.
 */

export type SocialSignInPhase =
  | { phase: "unconfigured" }
  | { phase: "started"; providerUrl: string }
  | { phase: "rate_limited" }
  | { phase: "provider_error"; code: string | null }
  | { phase: "state_invalid"; code: "state_mismatch" | "state_not_found" }
  | { phase: "account_not_linked" }
  | { phase: "email_unverified" }
  | { phase: "success" };

/**
 * The start is decided from four facts the flow already has. The order is the
 * policy: a deployment without credentials is unconfigured before the limiter
 * could report a block, and a refused call outranks a missing URL.
 */
export function socialStartPhase(input: {
  configured: boolean;
  rateLimited: boolean;
  callFailed: boolean;
  providerUrl: string | null;
}): SocialSignInPhase {
  if (!input.configured) return { phase: "unconfigured" };
  if (input.rateLimited) return { phase: "rate_limited" };
  if (input.callFailed || !input.providerUrl) {
    return { phase: "provider_error", code: null };
  }

  return { phase: "started", providerUrl: input.providerUrl };
}

/**
 * Map the login page's query parameters onto a named phase.
 *
 * `null` means the query carries no OAuth state at all. The raw values are
 * attacker-controllable, so an unknown status stays null and an unknown
 * provider code stays a provider error with the generic fallback copy.
 */
export function socialCallbackPhase(
  oauth: string | null,
  error: string | null,
): SocialSignInPhase | null {
  if (!oauth) return null;

  if (oauth === "rate-limited") return { phase: "rate_limited" };

  if (oauth === "unavailable") {
    // The app's own status value, not a provider code. It carries the
    // separate "not available right now" copy instead of the callback
    // fallback.
    return { phase: "provider_error", code: "unavailable" };
  }

  if (oauth !== "error") return null;

  switch (error) {
    case "state_mismatch":
    case "state_not_found":
      return { phase: "state_invalid", code: error };
    case "account_not_linked":
      return { phase: "account_not_linked" };
    case "email_not_verified":
      return { phase: "email_unverified" };
    default:
      return { phase: "provider_error", code: error };
  }
}

/** Known provider codes. Everything else keeps the generic fallback. */
const CALLBACK_MESSAGES: Record<string, string> = {
  access_denied: "Вход через Яндекс отменён.",
  account_not_linked:
    "Аккаунт с такой почтой уже существует. Сначала войдите по паролю, затем подключите Яндекс в настройках аккаунта.",
  email_not_found:
    "Яндекс не передал адрес электронной почты для этого аккаунта. Добавьте его в Яндексе и повторите попытку.",
  email_not_verified:
    "Подтвердите адрес электронной почты, прежде чем входить через Яндекс.",
  oauth_provider_not_found: "Вход через Яндекс не настроен на этом сервере.",
  state_mismatch: "Попытка входа истекла или была прервана. Повторите попытку.",
  state_not_found:
    "Попытка входа истекла или была прервана. Повторите попытку.",
  unable_to_get_user_info:
    "Яндекс не вернул нужные данные профиля. Повторите попытку.",
  unable_to_link_account:
    "Не удалось привязать этот аккаунт Яндекса. Войдите по паролю.",
};

/** The app's own status values, never a provider code. */
const STATUS_MESSAGES: Record<string, string> = {
  "rate-limited":
    "Слишком много попыток входа. Повторите через несколько минут.",
  unavailable: "Вход через Яндекс сейчас недоступен. Попробуйте позже.",
};

const CALLBACK_FALLBACK =
  "Не удалось завершить вход через Яндекс. Повторите попытку или войдите по паролю.";

/**
 * The copy for a phase, or null when the phase renders nothing (a start in
 * flight and the callback's terminal success).
 */
export function socialPhaseMessage(phase: SocialSignInPhase): string | null {
  switch (phase.phase) {
    case "started":
    case "success":
      return null;
    case "unconfigured":
      return STATUS_MESSAGES.unavailable;
    case "rate_limited":
      return STATUS_MESSAGES["rate-limited"];
    case "state_invalid":
      return CALLBACK_MESSAGES[phase.code];
    case "account_not_linked":
      return CALLBACK_MESSAGES.account_not_linked;
    case "email_unverified":
      return CALLBACK_MESSAGES.email_not_verified;
    case "provider_error":
      if (!phase.code) return CALLBACK_FALLBACK;
      return (
        CALLBACK_MESSAGES[phase.code] ??
        STATUS_MESSAGES[phase.code] ??
        CALLBACK_FALLBACK
      );
  }
}
