import type { Route } from "./+types/api.v1.estimates.$id";
import {
  apiError,
  apiJson,
  authenticateApi,
  methodNotAllowed,
  readApiBody,
  requireApiScope,
} from "../lib/integrations/api-http.server";
import {
  getApiEstimate,
  updateApiEstimate,
} from "../lib/integrations/api-estimates.server";
import { parseUpdateEstimateBody } from "../lib/integrations/api-inputs";

/** /api/v1/estimates/:id — read one document or edit its document block. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "estimates:read");

  if (denied) return denied;

  const row = await getApiEstimate(auth.principal.userId, params.id);

  if (!row) return apiError(404, "not_found", "Смета не найдена.");

  return apiJson(row, { headers: auth.headers });
}

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== "PATCH") {
    return methodNotAllowed("GET, PATCH");
  }

  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "estimates:write");

  if (denied) return denied;

  const body = await readApiBody(request);

  if (!body.ok) return body.response;

  const parsed = parseUpdateEstimateBody(body.value);

  if (!parsed.ok) {
    return apiError(400, "invalid_request", parsed.error, {
      field: parsed.field,
    });
  }

  const updated = await updateApiEstimate(
    auth.principal.userId,
    params.id,
    parsed.value,
  );

  if (!updated.ok) {
    return apiError(updated.status as 400, "invalid_request", updated.error);
  }

  return apiJson(updated.value, { headers: auth.headers });
}
