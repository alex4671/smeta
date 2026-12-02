import type { Route } from "./+types/_app.account_.export";
import { requireSession } from "../lib/auth/session.server";
import { buildAccountExport } from "../lib/legal/export.server";

/**
 * A resource route: the authenticated person downloads their own data as a
 * JSON attachment. It never renders a page and never accepts a user id from
 * the URL; the session decides whose data is exported.
 */
export async function loader({ context }: Route.LoaderArgs) {
  const session = requireSession(context);
  const payload = await buildAccountExport(session.user.id);

  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="smeta-data-export.json"',
      "cache-control": "no-store",
    },
  });
}
