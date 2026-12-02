import type { Route } from "./+types/api.logout";
import { auth } from "../lib/auth/auth.server";
import { HOME_PATH } from "../lib/auth/paths";
import { authRedirect } from "../lib/auth/session-response.server";
import { isSameOriginRequest } from "../lib/security/same-origin.server";

/**
 * Logout resource route. The dashboard form posts here, the session cookie is
 * cleared by Better Auth, and the browser is sent back to the home page.
 */
export function loader() {
  throw new Response("Method Not Allowed", {
    status: 405,
    headers: { Allow: "POST" },
  });
}

export async function action({ request }: Route.ActionArgs) {
  // A resource route is outside React Router's document-origin check, so a
  // cross-site form could otherwise clear the visitor's session cookies.
  if (!isSameOriginRequest(request)) {
    return new Response("Forbidden", { status: 403 });
  }

  const authResponse = await auth.api.signOut({
    headers: request.headers,
    asResponse: true,
  });

  throw authRedirect(HOME_PATH, authResponse);
}
