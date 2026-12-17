import type { Route } from "./+types/_app.avatar";
import { requireSession } from "../lib/auth/session.server";
import { readUserAvatar } from "../lib/profile/avatar.server";

/**
 * The signed-in user's own avatar bytes. The storage key never reaches the
 * browser: this route is the only way to read an uploaded avatar.
 */

const AVATAR_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;

function notFound(): never {
  throw new Response("Аватар не найден", {
    status: 404,
    statusText: "Not Found",
    headers: AVATAR_HEADERS,
  });
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const session = requireSession(context);
  const method = request.method.toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Метод не поддерживается.", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const avatar = await readUserAvatar(session.user.id, session.user.image);

  if (!avatar) notFound();

  const headers = {
    ...AVATAR_HEADERS,
    "Content-Type": avatar.mimeType,
    "Content-Length": String(avatar.bytes.byteLength),
  };

  if (method === "HEAD") return new Response(null, { status: 200, headers });

  return new Response(new Uint8Array(avatar.bytes), { status: 200, headers });
}
