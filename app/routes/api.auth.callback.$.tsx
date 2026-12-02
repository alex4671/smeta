import type { Route } from "./+types/api.auth.callback.$";
import { auth } from "../lib/auth/auth.server";

/**
 * Better Auth owns the OAuth callback: it verifies the state cookie, exchanges
 * the code, links or creates the account and issues the session cookie.
 *
 * Only this callback is mounted. The rest of Better Auth's HTTP surface stays
 * off because the app calls its server API from the credential and account
 * flows, not from the browser.
 */
export function loader({ request }: Route.LoaderArgs) {
  return auth.handler(request);
}

export function action({ request }: Route.ActionArgs) {
  return auth.handler(request);
}
