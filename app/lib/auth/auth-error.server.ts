import { locales } from "@better-auth/i18n";
import { z } from "zod";

/** Better Auth returns `{ message, code }` for known failures. */
const authErrorBody = z.object({
  message: z.string().trim().min(1),
  code: z.string().optional(),
});

export type AuthFailure = {
  message: string;
  code?: string;
  status: number;
};

/**
 * The Russian dictionary shipped by Better Auth's i18n plugin. The plugin
 * translates the API response itself; reading the same dictionary here keeps a
 * response that still carries its English message (an older body, or a thrown
 * provider failure reduced to its sentence) in step with it.
 */
const AUTH_FAILURE_KEYS: Array<[RegExp, string]> = [
  [/invalid email or password/i, "INVALID_EMAIL_OR_PASSWORD"],
  [/already exists/i, "USER_ALREADY_EXISTS"],
  [/email not verified/i, "EMAIL_NOT_VERIFIED"],
  [/invalid email/i, "INVALID_EMAIL"],
  [/already verified/i, "EMAIL_ALREADY_VERIFIED"],
  [/password is too short/i, "PASSWORD_TOO_SHORT"],
  [/password is too long/i, "PASSWORD_TOO_LONG"],
  [/invalid password/i, "INVALID_PASSWORD"],
  [/session expired/i, "SESSION_EXPIRED"],
  [/invalid token/i, "INVALID_TOKEN"],
  [/token expired/i, "TOKEN_EXPIRED"],
];

/** The code a response names, or the code its English sentence implies. */
function authFailureKey(
  code: string | undefined,
  message: string,
): string | null {
  if (code) return code;

  for (const [pattern, key] of AUTH_FAILURE_KEYS) {
    if (pattern.test(message)) return key;
  }

  return null;
}

function translatedFailureMessage(
  code: string | undefined,
  message: string,
): string {
  const key = authFailureKey(code, message);

  return (key && locales.ru[key]) ?? message;
}

export type AuthCall =
  | { ok: true; response: Response }
  | { ok: false; failure: AuthFailure };

/**
 * Read a failed Better Auth response without ever surfacing an unexpected
 * body. Callers decide whether the message is safe to show; this keeps the
 * parsing in one place.
 */
export async function readAuthFailure(
  response: Response,
  fallback: string,
): Promise<AuthFailure> {
  try {
    const parsed = authErrorBody.safeParse(await response.json());

    if (parsed.success) {
      const code = parsed.data.code;

      return {
        message: translatedFailureMessage(code, parsed.data.message),
        code,
        status: response.status,
      };
    }
  } catch {
    // The body was not JSON; use the fallback.
  }

  return { message: fallback, status: response.status };
}

/**
 * Run one Better Auth API call and normalise both failure shapes.
 *
 * A returned error response carries a code the flows map. A *thrown* error
 * does not: Better Auth's email callbacks reject with the provider's own
 * payload (a bounced recipient, a request id), and letting that escape turns
 * the route into a 500 page that can serialise the payload to the browser.
 * Anything thrown becomes the caller's generic failure instead.
 */
export async function callAuthApi(
  call: () => Promise<Response>,
  fallback: string,
): Promise<AuthCall> {
  try {
    const response = await call();

    if (response.ok) return { ok: true, response };

    return { ok: false, failure: await readAuthFailure(response, fallback) };
  } catch (error) {
    console.error("Better Auth call failed", error);
    return { ok: false, failure: { message: fallback, status: 502 } };
  }
}
