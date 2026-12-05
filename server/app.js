// @ts-check
import path from "node:path";

import { createRequestHandler } from "react-router";
import { loggerMiddleware } from "srvx/log";
import { staticMiddleware } from "srvx/static";

/**
 * The readiness probe the container healthcheck and the load balancer call.
 * Mirrors `app/routes/api.health.ts`; that route's path comes from its filename.
 */
export const HEALTH_PATH = "/api/health";

/** Documents that carry a one-time bearer token in their URL. */
const SENSITIVE_DOCUMENT_PATH = /^\/(reset-password|verify-email)(\/|$)/;

/** Hashed build assets never change under the same URL. */
const HASHED_ASSET_MAX_AGE = 31536000;
/** Everything else in the build directory (favicon, …) is short-lived. */
const OTHER_FILE_MAX_AGE = 3600;
/** Below this, gzip costs more than it saves. */
const MIN_COMPRESS_BYTES = 1024;

/**
 * srvx ships a short MIME table and falls back to application/octet-stream for
 * everything else. An .xlsx template must arrive as a spreadsheet, or a browser
 * may save it without the extension the user expects.
 *
 * @type {Record<string, string>}
 */
const STATIC_CONTENT_TYPES = {
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * The content type for a public file the static server does not know.
 *
 * @param {string} pathname
 * @returns {string | null}
 */
export function staticContentType(pathname) {
  return STATIC_CONTENT_TYPES[path.extname(pathname).toLowerCase()] ?? null;
}

const COMPRESSIBLE_TYPE =
  /^(?:text\/|application\/(?:javascript|json|xml|xhtml\+xml|manifest\+json)|[^;]+\+(?:json|text|xml))/i;

/**
 * The object form of what `createRequestHandler` accepts (the union also
 * allows a lazy build loader, which this module does not need).
 *
 * @typedef {Extract<Parameters<typeof createRequestHandler>[0], { entry: unknown }>} ServerBuild
 */
/** @typedef {import("srvx").ServerMiddleware} ServerMiddleware */

/**
 * @typedef {object} AssetPaths
 * @property {string} assetsBuildDirectory absolute directory to serve from
 * @property {string} assetsBase URL prefix the hashed assets live under
 */

/**
 * Where the client assets live on disk and under which URL prefix, derived
 * from the build manifest instead of guessed from the project layout.
 *
 * @param {Pick<ServerBuild, "assetsBuildDirectory" | "publicPath">} build
 * @param {string} [cwd]
 * @returns {AssetPaths}
 */
export function resolveAssetPaths(build, cwd = process.cwd()) {
  const assetsBuildDirectory = path.resolve(cwd, build.assetsBuildDirectory);
  const publicPath = build.publicPath.startsWith("/")
    ? build.publicPath
    : `/${build.publicPath}`;

  return {
    assetsBuildDirectory,
    assetsBase: path.posix.join(publicPath, "assets"),
  };
}

/**
 * Hosts allowed to submit actions, from the comma-separated env value.
 * `undefined` when nothing usable is configured.
 *
 * @param {string | undefined} value
 * @returns {string[] | undefined}
 */
export function parseAllowedActionOrigins(value) {
  const origins = value
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return origins?.length ? origins : undefined;
}

/**
 * @param {string} pathname
 * @returns {boolean}
 */
export function isHealthPath(pathname) {
  return pathname === HEALTH_PATH;
}

/** Query parameters whose values are bearer secrets in a link. */
const SECRET_QUERY_PARAM = /^(token|code|key|secret)$/i;

/** Paths whose second segment is a bearer token. */
const SECRET_PATH = /^\/(s|audit|team\/join)\/([^/]+)(.*)$/;

/**
 * The URL to show in the request log. Single-fetch requests
 * (e.g. `POST /_.data?index`) are an implementation detail, so they are logged
 * as the route they belong to. Passwords, verification links and public share
 * tokens are bearer secrets, so their values never reach the access log.
 * Returns the input untouched when it needs no rewrite, so callers can compare
 * identities.
 *
 * @param {URL} url
 * @returns {URL}
 */
export function displayLogUrl(url) {
  const display = new URL(url.href);
  let changed = false;

  if (display.pathname.endsWith(".data")) {
    const pathname = display.pathname.slice(0, -".data".length);
    display.pathname = pathname === "/_" ? "/" : pathname;
    changed = true;
  }

  const maskedPath = display.pathname.replace(
    SECRET_PATH,
    (_match, prefix, _token, rest) => `/${prefix}/[redacted]${rest}`,
  );
  if (maskedPath !== display.pathname) {
    display.pathname = maskedPath;
    changed = true;
  }

  for (const key of Array.from(display.searchParams.keys())) {
    if (SECRET_QUERY_PARAM.test(key)) {
      display.searchParams.set(key, "[redacted]");
      changed = true;
    }
  }

  return changed ? display : url;
}

/**
 * Whether a response should be gzipped on the way out. srvx already compresses
 * static files; this covers streamed route responses (SSR documents and
 * single-fetch payloads), which srvx never sees.
 *
 * @param {Request} request
 * @param {Response} response
 * @returns {boolean}
 */
export function shouldCompress(request, response) {
  if (!response.body) return false;
  if (request.method === "HEAD") return false;
  if (response.status === 204 || response.status === 304) return false;
  if (response.headers.has("content-encoding")) return false;
  if (!/\bgzip\b/i.test(request.headers.get("accept-encoding") ?? "")) {
    return false;
  }
  if (!COMPRESSIBLE_TYPE.test(response.headers.get("content-type") ?? "")) {
    return false;
  }

  const length = response.headers.get("content-length");
  return length === null || Number(length) >= MIN_COMPRESS_BYTES;
}

/**
 * Append one token to a Vary header without duplicating it or dropping the
 * existing tokens. Clients and shared caches key on the whole list, so
 * "Origin" and "Accept-Encoding" must survive when a cookie is added.
 *
 * @param {Headers} headers
 * @param {string} token
 * @returns {Headers}
 */
export function appendVary(headers, token) {
  const vary = headers.get("vary");

  if (vary === null) {
    headers.set("vary", token);
    return headers;
  }

  // RFC 9110: Vary: * cannot be combined with a field name.
  if (vary.trim() === "*") return headers;

  const present = vary
    .split(",")
    .some((entry) => entry.trim().toLowerCase() === token.toLowerCase());

  if (!present) headers.set("vary", `${vary}, ${token}`);

  return headers;
}

/**
 * Gzip a response when {@link shouldCompress} says so; otherwise return it
 * unchanged, so pass-through responses keep their identity.
 *
 * @param {Request} request
 * @param {Response} response
 * @returns {Response}
 */
export function compressResponse(request, response) {
  const body = response.body;
  if (!body || !shouldCompress(request, response)) return response;

  const headers = new Headers(response.headers);
  headers.set("content-encoding", "gzip");
  headers.delete("content-length");
  appendVary(headers, "Accept-Encoding");

  return new Response(body.pipeThrough(new CompressionStream("gzip")), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * HTML documents and React Router single-fetch payloads are the only dynamic
 * responses whose bytes can differ by session.
 */
const DOCUMENT_TYPE = /^text\/html\b/i;

/**
 * Whether a dynamic response is a document or a single-fetch payload. Static
 * files never reach the middleware that calls this, so they keep their
 * existing caching.
 *
 * @param {Request} request
 * @param {Response} response
 * @returns {boolean}
 */
export function isSessionDocument(request, response) {
  if (DOCUMENT_TYPE.test(response.headers.get("content-type") ?? "")) {
    return true;
  }

  return new URL(request.url).pathname.endsWith(".data");
}

/**
 * Mark a document response as session-specific: any shared cache must key on
 * the session cookie, and a response rendered for a signed-in visitor must
 * never be stored. Anonymous documents keep whatever caching they had.
 *
 * @param {Request} request
 * @param {Response} response
 * @returns {Response}
 */
export function applyDynamicCacheHeaders(request, response) {
  if (!isSessionDocument(request, response)) return response;
  if (response.status === 204 || response.status === 304) return response;

  const pathname = new URL(request.url).pathname;
  const sensitive = SENSITIVE_DOCUMENT_PATH.test(pathname);
  const cookie = request.headers.get("cookie");

  const headers = new Headers(response.headers);
  appendVary(headers, "Cookie");

  if (cookie || sensitive) headers.set("cache-control", "private, no-store");
  // Same-origin keeps the token out of cross-origin Referer headers while
  // preserving the Origin header a plain form POST needs for the CSRF check.
  if (sensitive) headers.set("referrer-policy", "same-origin");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Correct the content type of a public file the static middleware served as
 * binary. Only a successful file response is rewritten; a 404 that fell
 * through to React Router keeps its own headers.
 *
 * @param {ServerMiddleware} serveFiles
 * @returns {ServerMiddleware}
 */
function withPublicContentType(serveFiles) {
  return async (request, next) => {
    const response = await serveFiles(request, next);
    const type = staticContentType(new URL(request.url).pathname);

    if (!type || (response.status !== 200 && response.status !== 206)) {
      return response;
    }

    if (
      !/^application\/octet-stream\b/i.test(
        response.headers.get("content-type") ?? "",
      )
    ) {
      return response;
    }

    const headers = new Headers(response.headers);
    headers.set("content-type", type);

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

/**
 * Serve `/assets/<hash>` from the build's asset directory: the prefix is part
 * of the build manifest, so it is stripped before srvx sees the path.
 *
 * @param {ServerMiddleware} serveAssets
 * @param {string} assetsBase
 * @returns {ServerMiddleware}
 */
function assetsUnderBase(serveAssets, assetsBase) {
  const prefix = `${assetsBase}/`;

  return (request, next) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix)) return next();

    const rewritten = new URL(request.url);
    rewritten.pathname = url.pathname.slice(assetsBase.length);
    return serveAssets(new Request(rewritten, request), next);
  };
}

/**
 * Keep health probes out of the request log and log single-fetch requests
 * under the route they belong to.
 *
 * @param {ServerMiddleware} log
 * @returns {ServerMiddleware}
 */
function logRouteRequests(log) {
  return (request, next) => {
    const url = new URL(request.url);
    // Health probes run every few seconds; keep them out of the request log.
    if (isHealthPath(url.pathname)) return next();

    const display = displayLogUrl(url);
    if (display === url) return log(request, next);
    return log(new Request(display.href, { method: request.method }), () =>
      next(),
    );
  };
}

/**
 * Run the build's optional boot hook before the first request. React Router
 * keeps the server entry private, so a hook exported from `entry.server` is
 * the only way a build can start process-wide work (the billing clock) without
 * waiting for traffic. A build that exports nothing extra boots silently.
 *
 * @param {ServerBuild} build
 */
export function bootBuild(build) {
  const entryModule = /** @type {{ boot?: () => void } | undefined} */ (
    /** @type {unknown} */ (build.entry?.module)
  );

  entryModule?.boot?.();
}

/** @type {ServerMiddleware} */
const cacheDynamicResponses = async (request, next) =>
  applyDynamicCacheHeaders(request, await next());

/** @type {ServerMiddleware} */
const compressResponses = async (request, next) =>
  compressResponse(request, await next());

/**
 * Everything the production entry point needs, assembled from a build manifest
 * and an environment. Importing this module has no side effects, so each
 * behaviour can be exercised without a real build.
 *
 * @param {{ build: ServerBuild, env?: NodeJS.ProcessEnv }} options
 * @returns {{ fetch: import("srvx").FetchHandler, middleware: ServerMiddleware[] }}
 */
export function createServer({ build, env = process.env }) {
  bootBuild(build);

  const allowedActionOrigins = parseAllowedActionOrigins(
    env.ALLOWED_ACTION_ORIGINS,
  );
  const serverBuild = allowedActionOrigins
    ? { ...build, allowedActionOrigins }
    : build;

  const { assetsBuildDirectory, assetsBase } = resolveAssetPaths(serverBuild);

  // Hashed build assets can be cached forever; everything else (favicon, etc.)
  // gets a short lifetime. srvx compresses static files on the fly.
  const hashedAssets = staticMiddleware({
    dir: path.join(assetsBuildDirectory, "assets"),
    maxAge: HASHED_ASSET_MAX_AGE,
    immutable: true,
  });
  const otherFiles = staticMiddleware({
    dir: assetsBuildDirectory,
    maxAge: OTHER_FILE_MAX_AGE,
  });

  return {
    fetch: createRequestHandler(serverBuild, env.NODE_ENV),
    middleware: [
      assetsUnderBase(hashedAssets, assetsBase),
      withPublicContentType(otherFiles),
      logRouteRequests(loggerMiddleware()),
      cacheDynamicResponses,
      compressResponses,
    ],
  };
}
