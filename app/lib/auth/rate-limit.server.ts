/**
 * Fixed-window rate limiting for the credential flows.
 *
 * Better Auth rate-limits requests that go through its HTTP handler, but this
 * app calls `auth.api.*` from server actions, which bypasses that layer. The
 * limiter therefore lives here, next to the calls it protects.
 *
 * State is per process. That matches the current deployment (one SQLite
 * writer), but a multi-instance deployment needs shared storage instead.
 */

export type RateLimitRule = {
  /** Attempts allowed inside one window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
};

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  /** Seconds until the window resets; 0 while allowed. */
  retryAfterSeconds: number;
};

type Bucket = {
  count: number;
  resetAt: number;
};

const buckets = new Map<string, Bucket>();
/** Safety valve: keep a hostile flood of keys from growing the map forever. */
const MAX_BUCKETS = 10_000;

export const AUTH_RATE_LIMITS = {
  signInByIp: { limit: 30, windowMs: 15 * 60_000 },
  signInByEmail: { limit: 10, windowMs: 15 * 60_000 },
  oauthStartByIp: { limit: 30, windowMs: 15 * 60_000 },
  signUpByIp: { limit: 50, windowMs: 60 * 60_000 },
  resetRequestByIp: { limit: 10, windowMs: 15 * 60_000 },
  resetRequestByEmail: { limit: 3, windowMs: 60 * 60_000 },
  resetSubmitByIp: { limit: 10, windowMs: 15 * 60_000 },
  resendVerificationByUser: { limit: 3, windowMs: 60 * 60_000 },
  resendVerificationByIp: { limit: 10, windowMs: 60 * 60_000 },
  resendVerificationByEmail: { limit: 3, windowMs: 60 * 60_000 },
  accountSensitiveByUser: { limit: 10, windowMs: 15 * 60_000 },
  accountEmailByUser: { limit: 5, windowMs: 60 * 60_000 },
} satisfies Record<string, RateLimitRule>;

/**
 * Public share pages are not credential flows, so they live in their own set.
 * The page and the PDF get separate buckets: a link may be read often but the
 * PDF is the expensive render a hostile visitor must not turn into a CPU
 * generator. Keys also include the token, so one busy link cannot exhaust the
 * budget of another for the same visitor.
 */
export const SHARE_RATE_LIMITS = {
  pageByViewer: { limit: 120, windowMs: 10 * 60_000 },
  pdfByViewer: { limit: 30, windowMs: 10 * 60_000 },
  /** A page renders a grid, so one view can read many photo URLs. */
  photoByViewer: { limit: 600, windowMs: 10 * 60_000 },
  /** The public approval form: one decision per visit, not a page render. */
  actionByViewer: { limit: 10, windowMs: 10 * 60_000 },
  /**
   * Starting a provider charge is the most expensive public write: it calls an
   * external API, so it gets the same tight window as approval.
   */
  paymentByViewer: { limit: 10, windowMs: 10 * 60_000 },
} satisfies Record<string, RateLimitRule>;

export type ShareRateLimitScope =
  | "page"
  | "pdf"
  | "photo"
  | "action"
  | "payment";

/**
 * The public estimate audit is a lead magnet: an anonymous visitor may create
 * a few summaries per hour, and the paid full report has its own render
 * budget. A created summary is cheap (no model call), but it still writes a
 * row, so the write is the tightest bucket.
 */
export const AUDIT_RATE_LIMITS = {
  createByIp: { limit: 5, windowMs: 60 * 60_000 },
  pageByViewer: { limit: 120, windowMs: 10 * 60_000 },
  fullByViewer: { limit: 30, windowMs: 10 * 60_000 },
} satisfies Record<string, RateLimitRule>;

export type AuditRateLimitScope = "create" | "page" | "full";

/** Consume the audit budget for one visitor and, when present, one token. */
export function consumeAuditRateLimit(
  scope: AuditRateLimitScope,
  request: Request,
  token = "",
  now = Date.now(),
): RateLimitResult {
  const rule =
    scope === "create"
      ? AUDIT_RATE_LIMITS.createByIp
      : scope === "page"
        ? AUDIT_RATE_LIMITS.pageByViewer
        : AUDIT_RATE_LIMITS.fullByViewer;
  const boundedToken = token.slice(0, 64);

  return consumeRateLimit(
    "audit:" + scope + ":" + clientIp(request) + ":" + boundedToken,
    rule,
    now,
  );
}

/**
 * The public brigade page has its own budgets. A page render and a photo read
 * are cheap but numerous; the lead form is the expensive write and gets the
 * smallest window. Keys include the slug, so one busy page cannot exhaust a
 * visitor's budget on another.
 */
export const BRIGADE_RATE_LIMITS = {
  pageByViewer: { limit: 120, windowMs: 10 * 60_000 },
  photoByViewer: { limit: 600, windowMs: 10 * 60_000 },
  leadByViewer: { limit: 5, windowMs: 10 * 60_000 },
} satisfies Record<string, RateLimitRule>;

export type BrigadeRateLimitScope = "page" | "photo" | "lead";

/** Consume one visitor's budget on one public page. */
export function consumeBrigadeRateLimit(
  scope: BrigadeRateLimitScope,
  request: Request,
  slug: string,
  now = Date.now(),
): RateLimitResult {
  const rule =
    scope === "page"
      ? BRIGADE_RATE_LIMITS.pageByViewer
      : scope === "photo"
        ? BRIGADE_RATE_LIMITS.photoByViewer
        : BRIGADE_RATE_LIMITS.leadByViewer;
  const boundedSlug = slug.slice(0, 64);

  return consumeRateLimit(
    `brigade:${scope}:${clientIp(request)}:${boundedSlug}`,
    rule,
    now,
  );
}

/** Keep a hostile oversized token from becoming a huge bucket key. */
const MAX_SHARE_KEY_TOKEN_LENGTH = 64;

/**
 * Consume the public-link budget for one visitor and one token. A blocked
 * result is rendered as 429 with `retryAfterSeconds` in `Retry-After`.
 */
export function consumeShareRateLimit(
  scope: ShareRateLimitScope,
  request: Request,
  token: string,
  now = Date.now(),
): RateLimitResult {
  const rule =
    scope === "page"
      ? SHARE_RATE_LIMITS.pageByViewer
      : scope === "pdf"
        ? SHARE_RATE_LIMITS.pdfByViewer
        : scope === "photo"
          ? SHARE_RATE_LIMITS.photoByViewer
          : scope === "payment"
            ? SHARE_RATE_LIMITS.paymentByViewer
            : SHARE_RATE_LIMITS.actionByViewer;
  const boundedToken = token.slice(0, MAX_SHARE_KEY_TOKEN_LENGTH);

  return consumeRateLimit(
    `share:${scope}:${clientIp(request)}:${boundedToken}`,
    rule,
    now,
  );
}

function prune(now: number) {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function consumeRateLimit(
  key: string,
  rule: RateLimitRule,
  now = Date.now(),
): RateLimitResult {
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) prune(now);
    buckets.set(key, { count: 1, resetAt: now + rule.windowMs });

    return { allowed: true, remaining: rule.limit - 1, retryAfterSeconds: 0 };
  }

  if (bucket.count >= rule.limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  bucket.count += 1;

  return {
    allowed: true,
    remaining: rule.limit - bucket.count,
    retryAfterSeconds: 0,
  };
}

/**
 * How many proxies sit between the visitor and this process. Only the hop the
 * last of them appended is trustworthy: a client can put anything to the left
 * of it, so reading the first entry lets an attacker pick their own rate-limit
 * bucket. Defaults to the single reverse proxy the container runs behind.
 */
const DEFAULT_TRUSTED_PROXY_HOPS = 1;

function trustedProxyHops(): number {
  const raw = process.env.AUTH_TRUSTED_PROXY_HOPS?.trim();

  if (!raw) return DEFAULT_TRUSTED_PROXY_HOPS;

  const hops = Number(raw);

  return Number.isInteger(hops) && hops >= 0
    ? hops
    : DEFAULT_TRUSTED_PROXY_HOPS;
}

/**
 * The visitor's address as the trusted proxy saw it.
 *
 * Only the hop appended by the last trusted proxy is read. A chain shorter
 * than the configured hop count means the request did not come through the
 * expected proxies: fail closed instead of trusting the leftmost (client-
 * supplied) entry. For the same reason there is no `X-Real-IP` fallback —
 * a directly exposed process cannot distinguish that header from a forged one.
 * The deployment must have a proxy that appends (or overwrites) `X-Forwarded-For`.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");

  if (!forwarded) return "unknown";

  const chain = forwarded
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean);
  const hops = trustedProxyHops();

  if (chain.length === 0 || hops === 0 || chain.length < hops) {
    return "unknown";
  }

  return chain[chain.length - hops] ?? "unknown";
}

/**
 * The consumed result as an explicit outcome. `consumeRateLimit` keeps its
 * long-standing three-field shape for the callers and tests that read it; a
 * flow that wants a named state switches on this union instead of a boolean,
 * and still uses `rateLimitMessage` for the copy.
 */
export type RateLimitOutcome =
  | { phase: "allowed"; remaining: number }
  | { phase: "blocked"; retryAfterSeconds: number };

export function rateLimitOutcome(result: RateLimitResult): RateLimitOutcome {
  return result.allowed
    ? { phase: "allowed", remaining: result.remaining }
    : { phase: "blocked", retryAfterSeconds: result.retryAfterSeconds };
}

export function rateLimitMessage(result: RateLimitResult): string {
  const seconds = result.retryAfterSeconds;

  if (seconds >= 60) {
    const minutes = Math.ceil(seconds / 60);
    return `Слишком много попыток. Повторите через ${minutes} мин.`;
  }

  return `Слишком много попыток. Повторите через ${seconds} сек.`;
}

/** Test-only: drop every bucket so cases cannot leak state into each other. */
export function resetRateLimits() {
  buckets.clear();
}
