import type { Route } from "./+types/api.v1.clients.$id";
import {
  apiError,
  apiJson,
  authenticateApi,
  methodNotAllowed,
  readApiBody,
  requireApiScope,
} from "../lib/integrations/api-http.server";
import {
  getApiClient,
  updateApiClient,
} from "../lib/integrations/api-clients.server";
import { parseUpdateClientBody } from "../lib/integrations/api-inputs";

/** /api/v1/clients/:id — read or edit one client card. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "clients:read");

  if (denied) return denied;

  const row = await getApiClient(auth.principal.userId, params.id);

  if (!row) return apiError(404, "not_found", "Клиент не найден.");

  return apiJson(row, { headers: auth.headers });
}

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== "PATCH") {
    return methodNotAllowed("GET, PATCH");
  }

  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "clients:write");

  if (denied) return denied;

  const body = await readApiBody(request);

  if (!body.ok) return body.response;

  const parsed = parseUpdateClientBody(body.value);

  if (!parsed.ok) {
    return apiError(400, "invalid_request", parsed.error, {
      field: parsed.field,
    });
  }

  const updated = await updateApiClient(
    auth.principal.userId,
    params.id,
    parsed.value,
  );

  if (!updated.ok) {
    return apiError(updated.status as 400, "invalid_request", updated.error);
  }

  return apiJson(
    { ...updated.value, duplicate: updated.duplicate ?? false },
    { headers: auth.headers },
  );
}
