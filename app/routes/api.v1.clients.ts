import type { Route } from "./+types/api.v1.clients";
import {
  apiError,
  apiJson,
  authenticateApi,
  methodNotAllowed,
  parsePageParams,
  readApiBody,
  requireApiScope,
} from "../lib/integrations/api-http.server";
import {
  createApiClient,
  listApiClients,
} from "../lib/integrations/api-clients.server";
import { parseCreateClientBody } from "../lib/integrations/api-inputs";
import { decodeCursor } from "../lib/integrations/cursor";

/** /api/v1/clients — list and create owner-scoped client cards. */
export async function loader({ request }: Route.LoaderArgs) {
  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "clients:read");

  if (denied) return denied;

  const url = new URL(request.url);
  const page = parsePageParams(url);
  const cursor = page.cursor ? decodeCursor(page.cursor) : null;

  if (page.cursor && !cursor) {
    return apiError(400, "invalid_request", "Некорректный cursor.");
  }

  const listed = await listApiClients(auth.principal.userId, {
    limit: page.limit,
    cursor,
  });

  return apiJson(listed, { headers: auth.headers });
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return methodNotAllowed("GET, POST");
  }

  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "clients:write");

  if (denied) return denied;

  const body = await readApiBody(request);

  if (!body.ok) return body.response;

  const parsed = parseCreateClientBody(body.value);

  if (!parsed.ok) {
    return apiError(400, "invalid_request", parsed.error, {
      field: parsed.field,
    });
  }

  const created = await createApiClient(auth.principal.userId, parsed.value);

  if (!created) {
    return apiError(500, "server_error", "Клиент не создался.");
  }

  return apiJson(
    { ...created.value, duplicate: created.duplicate },
    { status: 201, headers: auth.headers },
  );
}
