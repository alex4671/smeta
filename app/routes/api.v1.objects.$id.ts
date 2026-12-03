import type { Route } from "./+types/api.v1.objects.$id";
import {
  apiError,
  apiJson,
  authenticateApi,
  methodNotAllowed,
  readApiBody,
  requireApiScope,
} from "../lib/integrations/api-http.server";
import {
  getApiObject,
  updateApiObject,
} from "../lib/integrations/api-clients.server";
import { parseUpdateObjectBody } from "../lib/integrations/api-inputs";

/** /api/v1/objects/:id — read or edit one site card. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "objects:read");

  if (denied) return denied;

  const row = await getApiObject(auth.principal.userId, params.id);

  if (!row) return apiError(404, "not_found", "Объект не найден.");

  return apiJson(row, { headers: auth.headers });
}

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== "PATCH") {
    return methodNotAllowed("GET, PATCH");
  }

  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "objects:write");

  if (denied) return denied;

  const body = await readApiBody(request);

  if (!body.ok) return body.response;

  const parsed = parseUpdateObjectBody(body.value);

  if (!parsed.ok) {
    return apiError(400, "invalid_request", parsed.error, {
      field: parsed.field,
    });
  }

  const updated = await updateApiObject(
    auth.principal.userId,
    params.id,
    parsed.value,
  );

  if (!updated.ok) {
    return apiError(updated.status as 400, "invalid_request", updated.error);
  }

  return apiJson(updated.value, { headers: auth.headers });
}
