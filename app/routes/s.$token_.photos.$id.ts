import type { Route } from "./+types/s.$token_.photos.$id";
import { consumeShareRateLimit } from "../lib/auth/rate-limit.server";
import { resolveShareLink } from "../lib/estimates/share-token.server";
import { getClientVisiblePhoto } from "../lib/photos/photos.server";
import { readPhotoBytes } from "../lib/photos/storage.server";

/**
 * A client-visible photo behind a share link. The token is the credential:
 * the photo must belong to the linked estimate and be visible to the client.
 * A hidden photo answers exactly like a missing one, and the storage key is
 * never part of the URL.
 */

const SHARE_PHOTO_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;

function notFound(): never {
  throw new Response("Фото не найдено", {
    status: 404,
    statusText: "Not Found",
    headers: SHARE_PHOTO_HEADERS,
  });
}

function tooManyRequests(retryAfterSeconds: number): Response {
  return new Response("Слишком много запросов. Попробуйте позже.", {
    status: 429,
    headers: {
      ...SHARE_PHOTO_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "Retry-After": String(Math.max(1, retryAfterSeconds)),
    },
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const method = request.method.toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Метод не поддерживается.", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const limit = consumeShareRateLimit("photo", request, params.token);

  if (!limit.allowed) throw tooManyRequests(limit.retryAfterSeconds);

  const share = await resolveShareLink(params.token);

  if (!share) notFound();

  const photo = await getClientVisiblePhoto(share.estimateId, params.id);

  if (!photo) notFound();

  const bytes = await readPhotoBytes(photo.storageKey);

  if (!bytes) notFound();

  const headers = {
    ...SHARE_PHOTO_HEADERS,
    "Content-Type": photo.mimeType,
    "Content-Length": String(bytes.byteLength),
  };

  if (method === "HEAD") return new Response(null, { status: 200, headers });

  return new Response(new Uint8Array(bytes), { status: 200, headers });
}
