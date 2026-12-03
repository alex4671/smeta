import type { Route } from "./+types/api.v1.estimates";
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
  createApiEstimate,
  listApiEstimateRowsForCsv,
  listApiEstimates,
} from "../lib/integrations/api-estimates.server";
import { parseCreateEstimateBody } from "../lib/integrations/api-inputs";
import { decodeCursor } from "../lib/integrations/cursor";
import { buildEstimateCsv } from "../lib/integrations/csv";

/**
 * /api/v1/estimates
 *
 * GET  list a keyset page, or the same rows as a Google Sheets-friendly CSV
 *      when `?format=csv`
 * POST create a draft with optional sections and lines
 *
 * Auth is a bearer API key and the plan's `api` capability. Money is integer
 * kopeck; quantity is integer thousandths, the same units the editor stores.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "estimates:read");

  if (denied) return denied;

  const url = new URL(request.url);

  if (url.searchParams.get("format") === "csv") {
    const rows = await listApiEstimateRowsForCsv(auth.principal.userId);
    const csv = buildEstimateCsv(rows);

    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'inline; filename="smeta-estimates.csv"',
        "cache-control": "no-store",
      },
    });
  }

  const page = parsePageParams(url);
  const cursor = page.cursor ? decodeCursor(page.cursor) : null;

  if (page.cursor && !cursor) {
    return apiError(400, "invalid_request", "Некорректный cursor.");
  }

  const listed = await listApiEstimates(auth.principal.userId, {
    status: url.searchParams.get("status"),
    limit: page.limit,
    cursor,
  });

  if (!listed.ok) {
    return apiError(400, "invalid_request", listed.error);
  }

  return apiJson(listed.value, { headers: auth.headers });
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return methodNotAllowed("GET, POST");
  }

  const auth = await authenticateApi(request);

  if (!auth.ok) return auth.response;

  const denied = requireApiScope(auth.principal, "estimates:write");

  if (denied) return denied;

  const body = await readApiBody(request);

  if (!body.ok) return body.response;

  const parsed = parseCreateEstimateBody(body.value);

  if (!parsed.ok) {
    return apiError(400, "invalid_request", parsed.error, {
      field: parsed.field,
    });
  }

  const created = await createApiEstimate(auth.principal.userId, parsed.value);

  if (!created.ok) {
    return apiError(created.status as 400, "invalid_request", created.error, {
      field: created.field,
    });
  }

  return apiJson(created.value, { status: 201, headers: auth.headers });
}
