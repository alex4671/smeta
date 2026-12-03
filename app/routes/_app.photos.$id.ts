import type { Route } from "./+types/_app.photos.$id";
import { requireUser } from "../lib/auth/session.server";
import { getPhotoForOwner } from "../lib/photos/photos.server";
import { readPhotoBytes } from "../lib/photos/storage.server";

/**
 * Owner-only photo bytes. The editor renders each preview through this route,
 * so the storage key and the upload directory never reach the browser. A
 * missing row, a foreign row and a file lost from disk are the same 404.
 */

const PHOTO_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;

function notFound(): never {
  throw new Response("Фото не найдено", {
    status: 404,
    statusText: "Not Found",
    headers: PHOTO_HEADERS,
  });
}

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const method = request.method.toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Метод не поддерживается.", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const photo = await getPhotoForOwner(user.id, params.id);

  if (!photo) notFound();

  const bytes = await readPhotoBytes(photo.storageKey);

  if (!bytes) notFound();

  const headers = {
    ...PHOTO_HEADERS,
    "Content-Type": photo.mimeType,
    "Content-Length": String(bytes.byteLength),
  };

  if (method === "HEAD") return new Response(null, { status: 200, headers });

  return new Response(new Uint8Array(bytes), { status: 200, headers });
}
