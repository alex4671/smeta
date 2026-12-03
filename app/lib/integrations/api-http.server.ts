import { getEntitlements } from "../billing/entitlement.server";
import { consumeRateLimit } from "../auth/rate-limit.server";
import {
  lookupApiKey,
  principalHasScope,
  touchApiKey,
  type ApiPrincipal,
} from "./api-keys.server";
import type { ApiScope } from "./api-key";

/**
 * The public API's transport contract: one error shape, bearer auth, a plan
 * gate and a per-key rate limit.
 *
 * Keys are checked before the plan so a revoked key is always 401, even when
 * the owner has also downgraded. A valid key whose owner lost the `api`
 * capability is 403 `plan_required` — the credential is real, the feature is
 * not in the plan, and the message says which plan has it.
 *
 * Error bodies never echo the key, the request body or a provider response.
 */

export type ApiErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "plan_required"
  | "not_found"
  | "method_not_allowed"
  | "rate_limited"
  | "payload_too_large"
  | "server_error";

export const API_RATE_LIMIT = { limit: 120, windowMs: 60_000 };
const MAX_BODY_BYTES = 256 * 1024;

export function apiJson(
  value: unknown,
  init: { status?: number; headers?: HeadersInit } = {},
): Response {
  const headers = new Headers(init.headers);

  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");

  return new Response(JSON.stringify(value), {
    status: init.status ?? 200,
    headers,
  });
}

export function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  options: { headers?: HeadersInit; field?: string } = {},
): Response {
  const headers = new Headers(options.headers);

  if (status === 401) {
    headers.set("www-authenticate", 'Bearer realm="smeta"');
  }

  return apiJson(
    {
      error: {
        code,
        message,
        ...(options.field ? { field: options.field } : {}),
      },
    },
    { status, headers },
  );
}

export function methodNotAllowed(allow: string): Response {
  return apiError(405, "method_not_allowed", "Метод не поддерживается.", {
    headers: { allow },
  });
}

/** Read a JSON body under a hard size cap; invalid JSON is a 400, not a 500. */
export async function readApiBody(
  request: Request,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "0");

  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return {
      ok: false,
      response: apiError(
        413,
        "payload_too_large",
        "Тело запроса больше 256 КБ.",
      ),
    };
  }

  const raw = await request.text();

  if (raw.length > MAX_BODY_BYTES) {
    return {
      ok: false,
      response: apiError(
        413,
        "payload_too_large",
        "Тело запроса больше 256 КБ.",
      ),
    };
  }

  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return {
      ok: false,
      response: apiError(400, "invalid_request", "Тело должно быть JSON."),
    };
  }
}

function bearerKey(request: Request): string | null {
  const header = request.headers.get("authorization");

  if (header) {
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());

    if (match?.[1]) return match[1].trim();
  }

  const fallback = request.headers.get("x-api-key")?.trim();

  return fallback && fallback.length > 0 ? fallback : null;
}

export type ApiAuthSuccess = {
  ok: true;
  principal: ApiPrincipal;
  headers: Headers;
};

export type ApiAuthFailure = { ok: false; response: Response };

/**
 * Authenticate one request, enforce the plan gate and consume the key's
 * budget. The returned headers carry the rate-limit state so a client can
 * back off before it is blocked.
 */
export async function authenticateApi(
  request: Request,
  now: Date = new Date(),
): Promise<ApiAuthSuccess | ApiAuthFailure> {
  const key = bearerKey(request);

  if (!key || key.length > 200) {
    return {
      ok: false,
      response: apiError(
        401,
        "unauthorized",
        "Передайте API-ключ в заголовке Authorization: Bearer.",
      ),
    };
  }

  const lookup = await lookupApiKey(key);

  if (!lookup.ok) {
    return {
      ok: false,
      response: apiError(401, "unauthorized", "Неверный или отозванный ключ."),
    };
  }

  const entitlements = await getEntitlements(lookup.principal.userId, now);

  if (!entitlements.features.api) {
    return {
      ok: false,
      response: apiError(
        403,
        "plan_required",
        "API доступен на тарифе «Бригада». Обновите тариф в разделе «Оплата».",
      ),
    };
  }

  const limit = consumeRateLimit(
    "api-key:" + lookup.principal.keyId,
    API_RATE_LIMIT,
    now.getTime(),
  );

  const headers = new Headers({
    "x-ratelimit-limit": String(API_RATE_LIMIT.limit),
    "x-ratelimit-remaining": String(limit.remaining),
  });

  if (!limit.allowed) {
    headers.set("retry-after", String(limit.retryAfterSeconds));

    return {
      ok: false,
      response: apiError(
        429,
        "rate_limited",
        "Слишком много запросов. Повторите через " +
          limit.retryAfterSeconds +
          " сек.",
        { headers },
      ),
    };
  }

  await touchApiKey(lookup.principal.keyId, now);

  return { ok: true, principal: lookup.principal, headers };
}

/** One question per endpoint: does this key grant the direction I need? */
export function requireApiScope(
  principal: ApiPrincipal,
  scope: ApiScope,
): Response | null {
  return principalHasScope(principal, scope)
    ? null
    : apiError(403, "forbidden", "У ключа нет права " + scope + ".");
}

export type PageParams = { limit: number; cursor: string | null };

export function parsePageParams(
  url: URL,
  {
    defaultLimit = 50,
    maxLimit = 100,
  }: { defaultLimit?: number; maxLimit?: number } = {},
): PageParams {
  const rawLimit = Number(url.searchParams.get("limit") ?? defaultLimit);
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, maxLimit)
      : defaultLimit;
  const rawCursor = url.searchParams.get("cursor");

  return {
    limit,
    cursor: rawCursor && rawCursor.length > 0 ? rawCursor : null,
  };
}
