/**
 * Whether a request comes from this app's own origin.
 *
 * Resource routes (a route file with only an action) are not covered by React
 * Router's action origin check, so a state-changing one has to verify the
 * Origin itself. Browsers attach Origin to cross-site form posts; a request
 * without one comes from a non-browser client, which CSRF does not protect
 * against. An opaque `null` origin is a sandboxed document and is refused.
 */
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");

  if (origin === null) return true;
  if (origin === "null") return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
