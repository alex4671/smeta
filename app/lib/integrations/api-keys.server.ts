import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, isNull } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import { apiKey } from "../db/integrations-schema";
import {
  API_KEY_NAME_MAX,
  formatApiScopes,
  hasApiScope,
  maskApiKey,
  normalizeApiScopes,
  parseApiScopes,
  type ApiScope,
} from "./api-key";
import { generateApiKey, hashApiKey } from "./secrets.server";

/**
 * API key storage and lookup.
 *
 * Creation returns the plaintext key exactly once. The row keeps its hash and
 * a masked hint; no loader, journal or log ever sees the full value again.
 * Revocation is a timestamp, not a delete, so the owner's journal can still
 * say which credential a request used.
 */

export type ApiKeyRow = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: ApiScope[];
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

export type CreatedApiKey = ApiKeyRow & { key: string };

export type CreateApiKeyResult =
  | { ok: true; key: CreatedApiKey }
  | { ok: false; error: string };

export async function createApiKey(
  userId: string,
  input: { name: string; scopes: readonly string[] },
): Promise<CreateApiKeyResult> {
  const entitlements = await getEntitlements(userId);

  if (!entitlements.features.api) {
    return {
      ok: false,
      error:
        "API входит в тариф «Бригада». Оформите его, чтобы создавать ключи.",
    };
  }

  const name = input.name.trim();

  if (name.length === 0) {
    return { ok: false, error: "Укажите название ключа." };
  }

  if (name.length > API_KEY_NAME_MAX) {
    return {
      ok: false,
      error: "Название ключа не длиннее " + API_KEY_NAME_MAX + " символов.",
    };
  }

  const scopes = normalizeApiScopes(input.scopes);

  if (scopes.length === 0) {
    return { ok: false, error: "Выберите хотя бы одно право доступа." };
  }

  const key = generateApiKey();
  const id = randomUUID();
  const now = new Date();
  const keyPrefix = maskApiKey(key);

  await db
    .insert(apiKey)
    .values({
      id,
      userId,
      name,
      keyPrefix,
      keyHash: hashApiKey(key),
      scopes: formatApiScopes(scopes),
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return {
    ok: true,
    key: {
      id,
      key,
      name,
      keyPrefix,
      scopes,
      createdAt: now,
      lastUsedAt: null,
      revokedAt: null,
    },
  };
}

export async function listApiKeys(userId: string): Promise<ApiKeyRow[]> {
  const rows = await db
    .select()
    .from(apiKey)
    .where(eq(apiKey.userId, userId))
    .orderBy(desc(apiKey.createdAt), asc(apiKey.id));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: parseApiScopes(row.scopes),
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    revokedAt: row.revokedAt,
  }));
}

export async function revokeApiKey(
  userId: string,
  keyId: string,
): Promise<boolean> {
  const result = await db
    .update(apiKey)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiKey.id, keyId),
        eq(apiKey.userId, userId),
        isNull(apiKey.revokedAt),
      ),
    )
    .run();

  return result.changes > 0;
}

export type ApiPrincipal = {
  keyId: string;
  userId: string;
  scopes: ApiScope[];
};

export type ApiKeyLookup =
  | { ok: true; principal: ApiPrincipal }
  | { ok: false; reason: "revoked" | "missing" };

/**
 * Resolve a plaintext key to its owner and scopes. A revoked or unknown key
 * gets the same answer, so the endpoint never says which one it was.
 */
export async function lookupApiKey(key: string): Promise<ApiKeyLookup> {
  const [row] = await db
    .select()
    .from(apiKey)
    .where(eq(apiKey.keyHash, hashApiKey(key)))
    .limit(1);

  if (!row) return { ok: false, reason: "missing" };
  if (row.revokedAt !== null) return { ok: false, reason: "revoked" };

  return {
    ok: true,
    principal: {
      keyId: row.id,
      userId: row.userId,
      scopes: parseApiScopes(row.scopes),
    },
  };
}

/** Record use, but not on every request: one write per five minutes is enough. */
export async function touchApiKey(
  keyId: string,
  now: Date = new Date(),
): Promise<void> {
  const [row] = await db
    .select({ lastUsedAt: apiKey.lastUsedAt })
    .from(apiKey)
    .where(eq(apiKey.id, keyId))
    .limit(1);

  if (
    row?.lastUsedAt &&
    now.getTime() - row.lastUsedAt.getTime() < 5 * 60_000
  ) {
    return;
  }

  await db
    .update(apiKey)
    .set({ lastUsedAt: now })
    .where(eq(apiKey.id, keyId))
    .run();
}

/** The endpoint guard: a key with the wrong direction is refused, not filtered. */
export function principalHasScope(
  principal: ApiPrincipal,
  scope: ApiScope,
): boolean {
  return hasApiScope(principal.scopes, scope);
}
