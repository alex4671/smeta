/**
 * Content-Security-Policy for document responses.
 *
 * Scripts are the dangerous part and are nonce-gated: React Router streams an
 * inline bootstrap script, and Mantine renders an inline colour-scheme script
 * before paint. Both receive the per-request nonce. Styles cannot use a nonce
 * for inline style attributes, so they keep 'unsafe-inline' while still being
 * restricted to same-origin stylesheets.
 *
 * Kept pure so the policy can be asserted in a unit test.
 */
export function buildCsp(nonce: string, { https }: { https: boolean }): string {
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self' 'nonce-" + nonce + "'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "manifest-src 'self'",
  ];

  // Only meaningful over TLS; on plain HTTP it would rewrite localhost.
  if (https) directives.push("upgrade-insecure-requests");

  return directives.join("; ");
}
