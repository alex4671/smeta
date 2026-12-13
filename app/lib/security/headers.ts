/**
 * Response headers every route should carry. Kept pure so the HTTPS branch is
 * testable without a server.
 *
 * The Content-Security-Policy is not here: it needs the per-request nonce, so
 * the server entry sets it (see app/entry.server.tsx and lib/security/csp.ts).
 */
export function applySecurityHeaders(
  headers: Headers,
  { https }: { https: boolean },
): Headers {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  // The estimate form offers browser dictation, so the page itself must be
  // allowed to use the microphone: `microphone=()` would make Chrome report
  // "not-allowed" and hide the permission from the site settings entirely.
  headers.set(
    "Permissions-Policy",
    "camera=(), geolocation=(), microphone=(self)",
  );

  if (https) {
    headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  }

  return headers;
}
