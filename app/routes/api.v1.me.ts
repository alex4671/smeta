import type { Route } from "./+types/api.v1.me";
import {
  apiJson,
  authenticateApi,
  methodNotAllowed,
} from "../lib/integrations/api-http.server";

/**
 * /api/v1/me — a cheap credential check an integration runs on install. It
 * returns the key id and scopes, never the key, the user or the plan details.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  return apiJson(
    {
      keyId: auth.principal.keyId,
      scopes: auth.principal.scopes,
    },
    { headers: auth.headers },
  );
}

/** This route has no write action; refuse non-GET methods explicitly. */
export function action() {
  return methodNotAllowed("GET, HEAD");
}
