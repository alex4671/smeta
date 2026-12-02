import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  signInSocial: vi.fn<(options: unknown) => Promise<Response>>(),
}));

vi.mock("../../app/lib/auth/auth.server", () => ({ auth: { api } }));
vi.mock("../../app/lib/auth/yandex-config.server", () => ({
  isYandexEnabled: false,
  yandexCredentials: null,
  isYandexHalfConfigured: false,
}));

import { oauthStatusMessage } from "../../app/lib/auth/oauth-errors";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";
import {
  socialCallbackPhase,
  socialPhaseMessage,
  socialStartPhase,
  type SocialSignInPhase,
} from "../../app/lib/auth/social-phase";
import { startYandexSignIn } from "../../app/lib/auth/social-flow.server";

const FALLBACK =
  "Не удалось завершить вход через Яндекс. Повторите попытку или войдите по паролю.";
const UNAVAILABLE = "Вход через Яндекс сейчас недоступен. Попробуйте позже.";
const INTERRUPTED =
  "Попытка входа истекла или была прервана. Повторите попытку.";

function request(ip = "203.0.113.9"): Request {
  return new Request("http://localhost/auth/yandex", {
    headers: { "x-forwarded-for": ip },
  });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function targetOf(response: Response): {
  pathname: string;
  oauth: string | null;
} {
  const url = new URL(
    response.headers.get("location") ?? "",
    "http://localhost",
  );
  return { pathname: url.pathname, oauth: url.searchParams.get("oauth") };
}

describe("social start phase", () => {
  const cases: Array<{
    name: string;
    input: Parameters<typeof socialStartPhase>[0];
    expected: SocialSignInPhase;
  }> = [
    {
      name: "an unconfigured deployment even when the limiter would block",
      input: {
        configured: false,
        rateLimited: true,
        callFailed: false,
        providerUrl: null,
      },
      expected: { phase: "unconfigured" },
    },
    {
      name: "a blocked start",
      input: {
        configured: true,
        rateLimited: true,
        callFailed: false,
        providerUrl: null,
      },
      expected: { phase: "rate_limited" },
    },
    {
      name: "a refused provider call",
      input: {
        configured: true,
        rateLimited: false,
        callFailed: true,
        providerUrl: null,
      },
      expected: { phase: "provider_error", code: null },
    },
    {
      name: "a success without a provider URL",
      input: {
        configured: true,
        rateLimited: false,
        callFailed: false,
        providerUrl: null,
      },
      expected: { phase: "provider_error", code: null },
    },
    {
      name: "a start with a provider URL",
      input: {
        configured: true,
        rateLimited: false,
        callFailed: false,
        providerUrl: "https://oauth.yandex.com/authorize",
      },
      expected: {
        phase: "started",
        providerUrl: "https://oauth.yandex.com/authorize",
      },
    },
  ];

  for (const entry of cases) {
    it("names " + entry.name, () => {
      expect(socialStartPhase(entry.input)).toEqual(entry.expected);
    });
  }
});

describe("social callback phase", () => {
  const cases: Array<{
    name: string;
    oauth: string | null;
    error: string | null;
    phase: SocialSignInPhase | null;
  }> = [
    {
      name: "no OAuth state",
      oauth: null,
      error: "access_denied",
      phase: null,
    },
    {
      name: "the app's rate-limit status",
      oauth: "rate-limited",
      error: null,
      phase: { phase: "rate_limited" },
    },
    {
      name: "the app's unavailable status",
      oauth: "unavailable",
      error: null,
      phase: { phase: "provider_error", code: "unavailable" },
    },
    {
      name: "an expired state",
      oauth: "error",
      error: "state_mismatch",
      phase: { phase: "state_invalid", code: "state_mismatch" },
    },
    {
      name: "a missing state",
      oauth: "error",
      error: "state_not_found",
      phase: { phase: "state_invalid", code: "state_not_found" },
    },
    {
      name: "an unlinked account",
      oauth: "error",
      error: "account_not_linked",
      phase: { phase: "account_not_linked" },
    },
    {
      name: "an unconfirmed provider address",
      oauth: "error",
      error: "email_not_verified",
      phase: { phase: "email_unverified" },
    },
    {
      name: "a cancelled consent",
      oauth: "error",
      error: "access_denied",
      phase: { phase: "provider_error", code: "access_denied" },
    },
    {
      name: "a provider without an address",
      oauth: "error",
      error: "email_not_found",
      phase: { phase: "provider_error", code: "email_not_found" },
    },
    {
      name: "a provider that is not configured",
      oauth: "error",
      error: "oauth_provider_not_found",
      phase: {
        phase: "provider_error",
        code: "oauth_provider_not_found",
      },
    },
    {
      name: "a profile the provider would not share",
      oauth: "error",
      error: "unable_to_get_user_info",
      phase: { phase: "provider_error", code: "unable_to_get_user_info" },
    },
    {
      name: "an account the app could not link",
      oauth: "error",
      error: "unable_to_link_account",
      phase: { phase: "provider_error", code: "unable_to_link_account" },
    },
    {
      name: "an unknown provider code",
      oauth: "error",
      error: "something-new",
      phase: { phase: "provider_error", code: "something-new" },
    },
    {
      name: "a missing provider code",
      oauth: "error",
      error: null,
      phase: { phase: "provider_error", code: null },
    },
    {
      name: "an unknown status value",
      oauth: "javascript:alert(1)",
      error: null,
      phase: null,
    },
  ];

  for (const entry of cases) {
    it("names " + entry.name, () => {
      expect(socialCallbackPhase(entry.oauth, entry.error)).toEqual(
        entry.phase,
      );
    });
  }

  it("always agrees with the login page's message contract", () => {
    fc.assert(
      fc.property(
        fc.option(fc.string(), { nil: null }),
        fc.option(fc.string(), { nil: null }),
        (oauth, error) => {
          const phase = socialCallbackPhase(oauth, error);

          expect(oauthStatusMessage(oauth, error)).toBe(
            phase === null ? null : socialPhaseMessage(phase),
          );
        },
      ),
    );
  });
});

describe("social phase message", () => {
  const cases: Array<[string, SocialSignInPhase, string | null]> = [
    ["an unconfigured deployment", { phase: "unconfigured" }, UNAVAILABLE],
    [
      "a start with a provider URL",
      { phase: "started", providerUrl: "https://oauth.yandex.com" },
      null,
    ],
    ["a completed callback", { phase: "success" }, null],
    [
      "a blocked start",
      { phase: "rate_limited" },
      "Слишком много попыток входа. Повторите через несколько минут.",
    ],
    [
      "an expired state",
      { phase: "state_invalid", code: "state_mismatch" },
      INTERRUPTED,
    ],
    [
      "a missing state",
      { phase: "state_invalid", code: "state_not_found" },
      INTERRUPTED,
    ],
    [
      "an unlinked account",
      { phase: "account_not_linked" },
      "Аккаунт с такой почтой уже существует. Сначала войдите по паролю, затем подключите Яндекс в настройках аккаунта.",
    ],
    [
      "an unconfirmed provider address",
      { phase: "email_unverified" },
      "Подтвердите адрес электронной почты, прежде чем входить через Яндекс.",
    ],
    [
      "a cancelled consent",
      { phase: "provider_error", code: "access_denied" },
      "Вход через Яндекс отменён.",
    ],
    [
      "the unavailable status",
      { phase: "provider_error", code: "unavailable" },
      UNAVAILABLE,
    ],
    [
      "an unknown provider code",
      { phase: "provider_error", code: "something-new" },
      FALLBACK,
    ],
    [
      "a missing provider code",
      { phase: "provider_error", code: null },
      FALLBACK,
    ],
  ];

  for (const [name, phase, message] of cases) {
    it("names " + name, () => {
      expect(socialPhaseMessage(phase)).toBe(message);
    });
  }
});

describe("startYandexSignIn unconfigured deployment", () => {
  beforeEach(() => {
    api.signInSocial.mockReset();
    resetRateLimits();
  });

  it("maps a failed start to the existing unavailable redirect", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    api.signInSocial.mockResolvedValue(
      json({ message: "Provider not found" }, 404),
    );

    const response = await startYandexSignIn(request());

    expect(targetOf(response)).toEqual({
      pathname: "/login",
      oauth: "unavailable",
    });

    const entries = info.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        machine: "social-sign-in",
        from: "idle",
        to: "unconfigured",
        outcome: "rejected",
      }),
    );
  });
});
