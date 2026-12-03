import { and, desc, eq, lt, or } from "drizzle-orm";

import {
  createClient,
  createObject,
  findOwnedClient,
  findOwnedObject,
  updateClient,
  updateObject,
  type ClientMutation,
} from "../clients/clients.server";
import type { ClientInput, ObjectInput } from "../clients/clients";
import { db } from "../db/db.server";
import { client, siteObject } from "../db/clients-schema";
import { encodeCursor, type ListCursor } from "./cursor";

/**
 * Client and object cards for the public API.
 *
 * The card is the identity, and the estimate keeps a text snapshot. An API
 * create or update goes through the same domain functions the UI uses, so the
 * duplicate warning, the trimmed name and the "only the owner" rule are the
 * same in both places.
 */

export type ApiClient = {
  id: string;
  name: string;
  phone: string | null;
  note: string;
  nextAction: string;
  createdAt: string;
  updatedAt: string;
};

export type ApiObject = {
  id: string;
  name: string;
  address: string | null;
  clientId: string | null;
  clientName: string | null;
  note: string;
  createdAt: string;
  updatedAt: string;
};

export type ApiPage<T> = {
  data: T[];
  nextCursor: string | null;
};

function cursorCondition(
  table: typeof client | typeof siteObject,
  cursor: ListCursor | null,
) {
  if (!cursor) return undefined;

  const at = new Date(cursor.at);

  return or(
    lt(table.createdAt, at),
    and(eq(table.createdAt, at), lt(table.id, cursor.id)),
  );
}

export async function listApiClients(
  userId: string,
  options: { limit: number; cursor: ListCursor | null },
): Promise<ApiPage<ApiClient>> {
  const where = cursorCondition(client, options.cursor);
  const rows = await db
    .select()
    .from(client)
    .where(
      where ? and(eq(client.userId, userId), where) : eq(client.userId, userId),
    )
    .orderBy(desc(client.createdAt), desc(client.id))
    .limit(options.limit + 1);
  const page = rows.slice(0, options.limit);
  const last = page.at(-1);

  return {
    data: page.map((row) => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      note: row.note,
      nextAction: row.nextAction,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
    nextCursor:
      rows.length > options.limit && last
        ? encodeCursor({ at: last.createdAt.getTime(), id: last.id })
        : null,
  };
}

export async function getApiClient(
  userId: string,
  clientId: string,
): Promise<ApiClient | null> {
  const row = await findOwnedClient(userId, clientId);

  if (!row) return null;

  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    note: row.note,
    nextAction: row.nextAction,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createApiClient(
  userId: string,
  input: ClientInput,
): Promise<{ value: ApiClient; duplicate: boolean } | null> {
  const created = await createClient(userId, input);
  const value = await getApiClient(userId, created.id);

  return value ? { value, duplicate: created.duplicate } : null;
}

export type ApiMutationResult<T> =
  | { ok: true; value: T; duplicate?: boolean }
  | { ok: false; status: number; error: string };

export async function updateApiClient(
  userId: string,
  clientId: string,
  patch: Partial<ClientInput>,
): Promise<ApiMutationResult<ApiClient>> {
  const current = await findOwnedClient(userId, clientId);

  if (!current) {
    return { ok: false, status: 404, error: "Клиент не найден." };
  }

  const result: ClientMutation = await updateClient(userId, clientId, {
    name: patch.name ?? current.name,
    phone: patch.phone === undefined ? current.phone : patch.phone,
    note: patch.note === undefined ? current.note : patch.note,
    nextAction:
      patch.nextAction === undefined ? current.nextAction : patch.nextAction,
  });

  if (!result.ok) {
    return { ok: false, status: 404, error: "Клиент не найден." };
  }

  const value = await getApiClient(userId, clientId);

  if (!value) {
    return { ok: false, status: 404, error: "Клиент не найден." };
  }

  return { ok: true, value, duplicate: result.duplicate };
}

export async function listApiObjects(
  userId: string,
  options: { limit: number; cursor: ListCursor | null },
): Promise<ApiPage<ApiObject>> {
  const where = cursorCondition(siteObject, options.cursor);
  const rows = await db
    .select({
      id: siteObject.id,
      name: siteObject.name,
      address: siteObject.address,
      clientId: siteObject.clientId,
      clientName: client.name,
      note: siteObject.note,
      createdAt: siteObject.createdAt,
      updatedAt: siteObject.updatedAt,
    })
    .from(siteObject)
    .leftJoin(client, eq(client.id, siteObject.clientId))
    .where(
      where
        ? and(eq(siteObject.userId, userId), where)
        : eq(siteObject.userId, userId),
    )
    .orderBy(desc(siteObject.createdAt), desc(siteObject.id))
    .limit(options.limit + 1);
  const page = rows.slice(0, options.limit);
  const last = page.at(-1);

  return {
    data: page.map((row) => ({
      id: row.id,
      name: row.name,
      address: row.address,
      clientId: row.clientId,
      clientName: row.clientName,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
    nextCursor:
      rows.length > options.limit && last
        ? encodeCursor({ at: last.createdAt.getTime(), id: last.id })
        : null,
  };
}

export async function getApiObject(
  userId: string,
  objectId: string,
): Promise<ApiObject | null> {
  const row = await findOwnedObject(userId, objectId);

  if (!row) return null;

  const owner = row.clientId
    ? await findOwnedClient(userId, row.clientId)
    : null;

  return {
    id: row.id,
    name: row.name,
    address: row.address,
    clientId: row.clientId,
    clientName: owner?.name ?? null,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createApiObject(
  userId: string,
  input: ObjectInput,
): Promise<ApiMutationResult<ApiObject>> {
  const result = await createObject(userId, input);

  if (!result.ok) {
    return { ok: false, status: 400, error: "Клиент не найден." };
  }

  const value = await getApiObject(userId, result.id);

  if (!value) {
    return { ok: false, status: 500, error: "Объект не создался." };
  }

  return { ok: true, value };
}

export async function updateApiObject(
  userId: string,
  objectId: string,
  patch: Partial<ObjectInput>,
): Promise<ApiMutationResult<ApiObject>> {
  const current = await findOwnedObject(userId, objectId);

  if (!current) {
    return { ok: false, status: 404, error: "Объект не найден." };
  }

  const result = await updateObject(userId, objectId, {
    name: patch.name ?? current.name,
    address: patch.address === undefined ? current.address : patch.address,
    clientId: patch.clientId === undefined ? current.clientId : patch.clientId,
    note: patch.note === undefined ? current.note : patch.note,
  });

  if (!result.ok) {
    return { ok: false, status: 400, error: "Клиент не найден." };
  }

  const value = await getApiObject(userId, objectId);

  if (!value) {
    return { ok: false, status: 404, error: "Объект не найден." };
  }

  return { ok: true, value };
}
