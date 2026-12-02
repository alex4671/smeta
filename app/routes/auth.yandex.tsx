import type { Route } from "./+types/auth.yandex";
import { startYandexSignIn } from "../lib/auth/social-flow.server";

/**
 * Starting OAuth is a top-level navigation, not a form POST. The provider
 * redirect leaves the app, and the document's `form-action 'self'` policy
 * would block a form submission that redirects to Yandex. The login and signup
 * buttons link here; the loader mints state and redirects to the provider.
 */
export function loader({ request }: Route.LoaderArgs) {
  return startYandexSignIn(request);
}
