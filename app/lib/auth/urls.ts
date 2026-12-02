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
