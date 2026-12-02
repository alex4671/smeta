import { z } from "zod";

import { auth } from "./auth.server";
import {
  callAuthApi,
  type AuthFailure as AuthApiFailure,
} from "./auth-error.server";
import { audit } from "./audit.server";
import { sendWelcomeEmail } from "./email-events.server";
import { SIGNED_IN_PATH } from "./paths";
import { logPhase } from "./phase-log.server";
import {
  AUTH_RATE_LIMITS,
  clientIp,
  consumeRateLimit,
  rateLimitMessage,
  rateLimitOutcome,
} from "./rate-limit.server";
import { authRedirect } from "./session-response.server";

const SIGN_IN_FALLBACK = "Не удалось войти. Попробуйте ещё раз.";
const SIGN_UP_FALLBACK = "Не удалось создать аккаунт. Попробуйте ещё раз.";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type FieldErrors = Partial<Record<"email" | "password", string>>;

export type LoginActionData = {
  error: string;
  email: string;
  /**
   * The credentials were right but the address is unconfirmed. The route
   * offers a resend instead of dead-ending the visitor.
   */
  needsVerification?: boolean;
};

/**
 * The three ways a sign-up can fail. `kind` is the discriminant: the route
 * cannot render "an error and no error", and only the taken-email state gets
 * the "sign in instead" edge.
 */
export type SignupActionData =
  | {
      /** Validation failed; Better Auth was not called. */
      kind: "field-errors";
      fieldErrors: FieldErrors;
      name: string;
      email: string;
    }
  | {
      /** The email already has an account. */
      kind: "account-exists";
      error: string;
      name: string;
      email: string;
    }
  | {
      /** Better Auth rejected the sign-up for any other reason. */
      kind: "auth-error";
      error: string;
      name: string;
      email: string;
    };

/**
 * Either the flow succeeded and produced the document redirect that carries
 * Better Auth's Set-Cookie headers, or the form should re-render with this
 * data and status.
 */
export type CredentialResult<T> =
  | { type: "redirect"; response: Response }
  | { type: "error"; data: T; status: number };

/**
 * The sign-in machine's named states.
 *
 *   idle            no submit yet; the route's initial state, never a run
 *   validation_error the body never reached Better Auth
 *   rate_limited    the IP or the address bucket refused the attempt
 *   auth_error      Better Auth refused the credentials, or the call failed
 *   unverified      the credentials were right but the address is unconfirmed
 *   success         terminal: a session was created and the redirect is ready
 *
 * `success` is a flow outcome, not a rendered state: the route throws its
 * redirect instead of painting it.
 */
export type SignInPhase =
  | { phase: "idle" }
  | { phase: "validation_error"; error: string; email: string }
  | { phase: "rate_limited"; error: string; email: string }
  | { phase: "auth_error"; error: string; email: string }
  | { phase: "unverified"; error: string; email: string }
  | { phase: "success" };

/**
 * The phase and the legacy result it reduces to. The result is byte-for-byte
 * the object `signIn` has always returned, so callers and tests that compare
 * it keep working while the route reads the phase.
 */
export type SignInRun = {
  phase: SignInPhase;
  result: CredentialResult<LoginActionData>;
};

const signInSchema = z
  .object({
    email: z.string().trim(),
    // Passwords are not trimmed: a leading or trailing space is part of what
    // the visitor chose, and silently changing it makes a valid password fail.
    password: z.string(),
  })
  .refine(
    ({ email, password }) => email.length > 0 && password.trim().length > 0,
    { message: "Введите электронную почту и пароль." },
  );

const signUpSchema = z.object({
  name: z.string().trim(),
  email: z
    .string()
    .trim()
    .min(1, "Введите электронную почту.")
    .regex(EMAIL_PATTERN, "Укажите корректный адрес электронной почты."),
  password: z
    .string()
    .min(1, "Придумайте пароль.")
    .refine((value) => value.trim().length > 0, "Придумайте пароль.")
    .min(8, "Используйте не менее 8 символов.")
    .max(128, "Используйте не более 128 символов."),
});

function formString(
  formData: FormData,
  name: string,
  { trim = true }: { trim?: boolean } = {},
): string {
  const value = formData.get(name);

  if (typeof value !== "string") return "";

  return trim ? value.trim() : value;
}

function fieldErrorsFor(error: z.ZodError): FieldErrors {
  const fieldErrors: FieldErrors = {};

  for (const issue of error.issues) {
    const field = issue.path[0];
    if (
      (field === "email" || field === "password") &&
      fieldErrors[field] === undefined
    ) {
      fieldErrors[field] = issue.message;
    }
  }

  return fieldErrors;
}

/** Better Auth's duplicate-email failure, distinct from other 422s. */
const EMAIL_TAKEN_MESSAGE = /already exists|уже существует/i;

type AuthFailure = AuthApiFailure & { reason?: "email-taken" };

/**
 * A duplicate email is the one failure with its own transition, so it carries
 * a reason the caller can act on. Everything else keeps the message the call
 * already reduced to a safe one.
 */
function authFailure(failure: AuthApiFailure): AuthFailure {
  const taken =
    failure.status === 422 && EMAIL_TAKEN_MESSAGE.test(failure.message);

  return taken ? { ...failure, reason: "email-taken" } : failure;
}

/**
 * Sign in through the Better Auth server API and name the transition.
 *
 * The API response owns the session cookie, so the redirect has to carry its
 * Set-Cookie headers. Better Auth only rate-limits its HTTP handler, and this
 * app calls the API directly, so the limiter sits here.
 *
 * Every return is one applied or rejected transition; the phase and the
 * legacy result are built together, so they cannot disagree.
 */
export async function runSignIn(
  request: Request,
  formData: FormData,
): Promise<SignInRun> {
  const run = await signInTransition(request, formData);

  logPhase(
    "sign-in",
    "idle",
    "submitted",
    run.phase.phase,
    run.phase.phase === "success" ? "applied" : "rejected",
  );

  return run;
}

async function signInTransition(
  request: Request,
  formData: FormData,
): Promise<SignInRun> {
  const values = {
    email: formString(formData, "email"),
    password: formString(formData, "password", { trim: false }),
  };
  const parsed = signInSchema.safeParse(values);

  if (!parsed.success) {
    const error = parsed.error.issues[0]?.message ?? SIGN_IN_FALLBACK;

    return {
      phase: { phase: "validation_error", error, email: values.email },
      result: {
        type: "error",
        data: { error, email: values.email },
        status: 400,
      },
    };
  }

  const { email, password } = parsed.data;
  const ip = clientIp(request);
  const ipLimit = consumeRateLimit(
    `sign-in:ip:${ip}`,
    AUTH_RATE_LIMITS.signInByIp,
  );

  if (rateLimitOutcome(ipLimit).phase === "blocked") {
    audit("sign-in.rate-limited", { ip, scope: "ip" });
    const error = rateLimitMessage(ipLimit);

    return {
      phase: { phase: "rate_limited", error, email },
      result: { type: "error", data: { error, email }, status: 429 },
    };
  }

  const emailLimit = consumeRateLimit(
    `sign-in:email:${email.toLowerCase()}`,
    AUTH_RATE_LIMITS.signInByEmail,
  );

  if (rateLimitOutcome(emailLimit).phase === "blocked") {
    audit("sign-in.rate-limited", { ip, scope: "email" });
    const error = rateLimitMessage(emailLimit);

    return {
      phase: { phase: "rate_limited", error, email },
      result: { type: "error", data: { error, email }, status: 429 },
    };
  }

  const call = await callAuthApi(
    () =>
      auth.api.signInEmail({
        body: { email, password },
        headers: request.headers,
        asResponse: true,
      }),
    SIGN_IN_FALLBACK,
  );

  if (!call.ok) {
    const failure = authFailure(call.failure);
    audit("sign-in.failed", { ip, email, status: failure.status });

    const data: LoginActionData = {
      error: failure.message,
      email,
      ...(failure.code === "EMAIL_NOT_VERIFIED"
        ? { needsVerification: true }
        : {}),
    };

    return {
      phase: {
        phase:
          failure.code === "EMAIL_NOT_VERIFIED" ? "unverified" : "auth_error",
        error: failure.message,
        email,
      },
      result: { type: "error", data, status: failure.status },
    };
  }

  audit("sign-in.succeeded", { ip, email });

  return {
    phase: { phase: "success" },
    result: {
      type: "redirect",
      response: authRedirect(SIGNED_IN_PATH, call.response),
    },
  };
}

/**
 * The legacy entry point the existing tests drive. It is the phase run's
 * result, so the two cannot drift.
 */
export async function signIn(
  request: Request,
  formData: FormData,
): Promise<CredentialResult<LoginActionData>> {
  return (await runSignIn(request, formData)).result;
}

/**
 * Create the account through the Better Auth server API. A successful sign-up
 * also starts a session, so the response cookie is forwarded with the
 * redirect. Field rules live here, next to the submit call they guard.
 */
/**
 * Create the account through the Better Auth server API and name the phase.
 *
 * The phase is decided from the response shape before the redirect is built,
 * because the phase chooses where the visitor goes: a usable account lands on
 * the dashboard, an account that still has to confirm its address lands on
 * sign-in with the notice. The welcome is sent in exactly one phase — the one
 * where the account can sign in immediately.
 *
 * Fail-closed rule: a body that parsed but carries no usable token (neither a
 * non-empty string nor `null`) becomes `auth_error`. A body that could not be
 * read at all keeps the legacy `active` answer with no welcome (C10), because
 * a body-less 200 is what the mocked and older responses look like.
 */
export type SignUpPhase =
  | {
      phase: "field_errors";
      fieldErrors: FieldErrors;
      name: string;
      email: string;
    }
  | {
      phase: "account_exists";
      error: string;
      name: string;
      email: string;
    }
  | {
      phase: "auth_error";
      error: string;
      name: string;
      email: string;
    }
  | { phase: "active" }
  | { phase: "verification_required" };

export type SignUpRun = {
  phase: SignUpPhase;
  result: CredentialResult<SignupActionData>;
  /**
   * The account the provider just created, when the response named one. The
   * route records the personal-data consent against it; a body-less legacy
   * response has no id and records nothing.
   */
  user: SignUpUser | null;
};

type SignUpErrorPhase = Extract<
  SignUpPhase,
  { phase: "field_errors" | "account_exists" | "auth_error" }
>;

/** One place maps a named error phase to the legacy action data. */
function signUpError(phase: SignUpErrorPhase, status: number): SignUpRun {
  const data: SignupActionData =
    phase.phase === "field_errors"
      ? {
          kind: "field-errors",
          fieldErrors: phase.fieldErrors,
          name: phase.name,
          email: phase.email,
        }
      : {
          kind:
            phase.phase === "account_exists" ? "account-exists" : "auth-error",
          error: phase.error,
          name: phase.name,
          email: phase.email,
        };

  return { phase, result: { type: "error", data, status }, user: null };
}

type SignUpUser = { id: string; name: string; email: string };

type SignUpPayload = {
  token?: unknown;
  user?: SignUpUser;
};

/** A body that never parsed is distinct from a parsed `null` body. */
const UNREADABLE = Symbol("unreadable-body");

async function readSignUpPayload(
  response: Response,
): Promise<SignUpPayload | null | typeof UNREADABLE> {
  try {
    return (await response.clone().json()) as SignUpPayload | null;
  } catch {
    return UNREADABLE;
  }
}

export async function runSignUp(
  request: Request,
  formData: FormData,
): Promise<SignUpRun> {
  const run = await signUpTransition(request, formData);

  logPhase(
    "sign-up",
    "idle",
    "submitted",
    run.phase.phase,
    run.phase.phase === "active" || run.phase.phase === "verification_required"
      ? "applied"
      : "rejected",
  );

  return run;
}

async function signUpTransition(
  request: Request,
  formData: FormData,
): Promise<SignUpRun> {
  const values = {
    name: formString(formData, "name"),
    email: formString(formData, "email"),
    password: formString(formData, "password", { trim: false }),
  };
  const parsed = signUpSchema.safeParse(values);

  if (!parsed.success) {
    return signUpError(
      {
        phase: "field_errors",
        fieldErrors: fieldErrorsFor(parsed.error),
        name: values.name,
        email: values.email,
      },
      400,
    );
  }

  const { name, email, password } = parsed.data;
  const ip = clientIp(request);
  const ipLimit = consumeRateLimit(
    `sign-up:ip:${ip}`,
    AUTH_RATE_LIMITS.signUpByIp,
  );

  // Sign-up has no separate rate-limit phase: the limit is one more refusal
  // the account form already knows how to render.
  if (rateLimitOutcome(ipLimit).phase === "blocked") {
    audit("sign-up.rate-limited", { ip });

    return signUpError(
      { phase: "auth_error", error: rateLimitMessage(ipLimit), name, email },
      429,
    );
  }

  const call = await callAuthApi(
    () =>
      auth.api.signUpEmail({
        // A blank name is stored as blank: "Anonymous" is a presentation
        // fallback, not a value the user chose, so the two stay distinguishable.
        body: { name, email, password },
        headers: request.headers,
        asResponse: true,
      }),
    SIGN_UP_FALLBACK,
  );

  if (!call.ok) {
    const failure = authFailure(call.failure);
    audit("sign-up.failed", { ip, email, status: failure.status });

    return signUpError(
      {
        phase:
          failure.reason === "email-taken" ? "account_exists" : "auth_error",
        error: failure.message,
        name,
        email,
      },
      failure.status,
    );
  }

  const payload = await readSignUpPayload(call.response);
  let phase: SignUpPhase;
  let createdUser: SignUpUser | null = null;

  if (
    payload !== UNREADABLE &&
    payload !== null &&
    typeof payload === "object" &&
    payload.user &&
    typeof payload.user === "object"
  ) {
    createdUser = payload.user;
  }

  let immediateUser: SignUpUser | null = null;

  if (payload === UNREADABLE || payload === null) {
    // No readable body: the legacy answer is a usable account, but there is
    // no user to welcome — exactly what the body-less responses always did.
    phase = { phase: "active" };
  } else if (typeof payload === "object") {
    const token = payload.token;

    if (token === null) {
      // Verification is required (or Better Auth returned its enumeration-safe
      // duplicate answer, C9): the account exists but cannot sign in yet.
      phase = { phase: "verification_required" };
    } else if (typeof token === "string" && token.length > 0) {
      phase = { phase: "active" };
      immediateUser = createdUser;
    } else {
      audit("sign-up.failed", { ip, email, status: 500 });

      return signUpError(
        {
          phase: "auth_error",
          error: SIGN_UP_FALLBACK,
          name,
          email,
        },
        500,
      );
    }
  } else {
    audit("sign-up.failed", { ip, email, status: 500 });

    return signUpError(
      { phase: "auth_error", error: SIGN_UP_FALLBACK, name, email },
      500,
    );
  }

  // Verification is when the welcome is due in production. Where the
  // deployment does not require it the account is usable immediately, so this
  // is the moment instead of before the visitor can sign in.
  if (phase.phase === "active" && immediateUser) {
    await sendWelcomeEmail(immediateUser);
  }

  audit("sign-up.succeeded", {
    ip,
    email,
    needsVerification: phase.phase === "verification_required",
  });

  return {
    phase,
    result: {
      type: "redirect",
      response: authRedirect(
        phase.phase === "verification_required"
          ? "/login?verify=1"
          : SIGNED_IN_PATH,
        call.response,
      ),
    },
    user: createdUser,
  };
}

/**
 * The legacy entry point the existing tests drive. It is the phase run's
 * result, so the two cannot drift.
 */
export async function signUp(
  request: Request,
  formData: FormData,
): Promise<CredentialResult<SignupActionData>> {
  return (await runSignUp(request, formData)).result;
}
