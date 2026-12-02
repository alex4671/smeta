import { redirectDocument } from "react-router";

/**
 * Better Auth writes cookies (session, cookie cache, sign-out) on its own
 * response. Copying the Set-Cookie headers is not optional: without them the
 * browser never learns the session changed.
 *
 * `getSetCookie` keeps each cookie separate; comma-joining them would corrupt
 * `Expires` values.
 */
export function authResponseHeaders(authResponse: Response): Headers {
  const headers = new Headers();

  for (const cookie of authResponse.headers.getSetCookie()) {
    headers.append("Set-Cookie", cookie);
  }

  return headers;
}

/**
 * Whether an auth response carries this app's session cookie. Better Auth only
 * creates a session on the first redemption of a verification link; a later
 * redemption succeeds without one, so the page must not assume the visitor is
 * signed in.
 */
export function hasSessionCookie(authResponse: Response): boolean {
  return authResponse.headers
    .getSetCookie()
    .some((cookie) => /(?:^|\.)session_token=/.test(cookie));
}

/**
 * `redirectDocument` forces a document navigation after sign-in/sign-out. A
 * client-side redirect here can land on the router's data URL
 * (`/dashboard.data`), which is not a page and 404s.
 */
export function authRedirect(
  location: string,
  authResponse: Response,
): Response {
  return redirectDocument(location, {
    headers: authResponseHeaders(authResponse),
  });
}
