import type { Route } from "./+types/b.$slug_.photos.$id";
import { optionalSession } from "../lib/auth/session.server";
import { consumeBrigadeRateLimit } from "../lib/auth/rate-limit.server";
import {
  findPublicPortfolioPhoto,
  resolveBrigadeBySlug,
} from "../lib/brigade/brigade.server";
import { readPhotoBytes } from "../lib/photos/storage.server";

/**
 * A portfolio photo on the public page. It is served only when the page is
 * entitled and on, the object is in the owner's portfolio, the estimate is
 * completed and the photo is client-visible. Everything else is a 404, never
 * a redirect or an empty image.
 *
 * A disabled page may still render its own owner preview; those requests keep
 * the session cookie and are served no-store, while a public page may cache
 * its images briefly.
 */

const PHOTO_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow",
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

function tooManyRequests(retryAfterSeconds: number): Response {
  return new Response("Слишком много запросов. Попробуйте позже.", {
    status: 429,
    headers: {
      ...PHOTO_HEADERS,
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

  const limit = consumeBrigadeRateLimit("photo", request, params.slug);

  if (!limit.allowed) throw tooManyRequests(limit.retryAfterSeconds);

  const resolved = await resolveBrigadeBySlug(params.slug);

  if (!resolved || !resolved.entitled) notFound();

  if (!resolved.page.enabled) {
    const session = await optionalSession(request);

    if (session?.user.id !== resolved.page.userId) notFound();
  }

  const photo = await findPublicPortfolioPhoto(resolved.page.userId, params.id);

  if (!photo) notFound();

  const bytes = await readPhotoBytes(photo.storageKey);

  if (!bytes) notFound();

  const headers = {
    ...PHOTO_HEADERS,
    "Cache-Control": resolved.page.enabled
      ? "public, max-age=300"
      : "private, no-store",
    "Content-Type": photo.mimeType,
    "Content-Length": String(bytes.byteLength),
  };

  if (method === "HEAD") return new Response(null, { status: 200, headers });

  return new Response(new Uint8Array(bytes), { status: 200, headers });
}
