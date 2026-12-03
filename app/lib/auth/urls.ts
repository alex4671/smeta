/**
 * The app's public origin. Better Auth writes links (reset, verification) and
 * cookies against it, so production must set it explicitly: a localhost
 * fallback would point links at the developer's machine.
 */
const DEV_APP_URL = "http://localhost:5173";

export function appUrl(): string {
  const value = process.env.BETTER_AUTH_URL?.trim() || DEV_APP_URL;
  return value.replace(/\/+$/, "");
}

export function appLink(path: string): string {
  return `${appUrl()}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * A post-auth destination must stay on this origin. Only a path is accepted:
 * `//evil.example` and `/\\evil.example` are parsed by the URL rules as
 * another origin and refused, so a crafted login link cannot turn into an
 * open redirect.
 */
export function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const raw = value.trim();

  if (raw.length === 0 || raw.length > 500) return null;

  let url: URL;

  try {
    url = new URL(raw, "http://smeta.local");
  } catch {
    return null;
  }

  if (url.origin !== "http://smeta.local") return null;

  return url.pathname + url.search + url.hash;
}
