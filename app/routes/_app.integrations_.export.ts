import type { Route } from "./+types/_app.integrations_.export";
import { requireUser } from "../lib/auth/session.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { listApiEstimateRowsForCsv } from "../lib/integrations/api-estimates.server";
import { buildEstimateCsv } from "../lib/integrations/csv";

/**
 * The authenticated CSV export: a resource route, so no page renders. It is
 * the same builder the API serves, which keeps the two downloads byte-for-byte
 * compatible. The plan gate matches /integrations.
 */
export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const entitlements = await getEntitlements(user.id);

  if (!entitlements.features.api) {
    throw new Response("Выгрузка доступна на тарифе «Бизнес».", {
      status: 403,
    });
  }

  const rows = await listApiEstimateRowsForCsv(user.id);
  const csv = buildEstimateCsv(rows);

  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="smeta-estimates.csv"',
      "cache-control": "no-store",
    },
  });
}
