import type { Route } from "./+types/_app.floor-plans.$id.file";
import { requireUser } from "../lib/auth/session.server";
import { readFloorPlanFile } from "../lib/floor-plan/floor-plan.server";

/**
 * Serve an owned plan file. The bytes live outside public/, so this route is
 * the only way to read them: a foreign or missing plan is a 404 and the
 * response is never cacheable by a shared cache.
 */
export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const file = await readFloorPlanFile(user.id, params.id);

  if (!file) {
    throw new Response("Файл планировки не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  const name = file.fileName.replace(/[\r\n"]/gu, "_");

  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "content-type": file.mimeType,
      "content-disposition":
        "inline; filename*=UTF-8''" + encodeURIComponent(name),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
