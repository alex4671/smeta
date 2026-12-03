/**
 * API key vocabulary: what a key may do, how a stored value is read back and
 * how the visible prefix looks. No crypto and no database live here, so the
 * settings page and the server share one definition without shipping the
 * hashing code to a browser bundle.
 *
 * A key is scoped per resource and per direction. Read and write are separate
 * grants on purpose: a key handed to a reporting tool should not be able to
 * create an estimate, and a key handed to a CRM should not be able to read
 * unrelated modules just because it can create a lead.
 */

export const API_SCOPES = [
  "estimates:read",
  "estimates:write",
  "clients:read",
  "clients:write",
  "objects:read",
  "objects:write",
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export const API_KEY_PREFIX = "smeta_sk_";
export const API_KEY_NAME_MAX = 80;

const SCOPE_LABELS: Record<ApiScope, string> = {
  "estimates:read": "Чтение смет",
  "estimates:write": "Создание и правка смет",
  "clients:read": "Чтение клиентов",
  "clients:write": "Создание и правка клиентов",
  "objects:read": "Чтение объектов",
  "objects:write": "Создание и правка объектов",
};

export function apiScopeLabel(scope: ApiScope): string {
  return SCOPE_LABELS[scope];
}

export function isApiScope(value: unknown): value is ApiScope {
  return (
    typeof value === "string" &&
    (API_SCOPES as readonly string[]).includes(value)
  );
}

/**
 * Deduplicate, order by the catalogue and drop unknown strings. The API only
 * ever issues catalogue scopes; a stored value that predates a rename reads
 * as empty rather than granting something the catalogue no longer names.
 */
export function normalizeApiScopes(input: readonly string[]): ApiScope[] {
  const wanted = new Set(input.filter(isApiScope));

  return API_SCOPES.filter((scope) => wanted.has(scope));
}

/** The comma-separated column read back as a scope list. */
export function parseApiScopes(stored: string): ApiScope[] {
  return normalizeApiScopes(stored.split(","));
}

export function formatApiScopes(scopes: readonly ApiScope[]): string {
  return normalizeApiScopes(scopes).join(",");
}

/** Whether the key grants a scope. Every endpoint asks this one question. */
export function hasApiScope(
  granted: readonly ApiScope[],
  required: ApiScope,
): boolean {
  return granted.includes(required);
}

/**
 * The visible hint: the fixed prefix plus the first six secret characters and
 * a last-four tail, e.g. `smeta_sk_7Fk2a9…c1D0`. It is enough to recognise a
 * key in a list and not enough to reconstruct it.
 */
export function maskApiKey(key: string): string {
  if (key.length <= 20) return API_KEY_PREFIX + "…";

  return key.slice(0, 14) + "…" + key.slice(-4);
}
