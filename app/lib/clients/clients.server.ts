import { randomUUID } from "node:crypto";

import { and, asc, eq, or, sql } from "drizzle-orm";

import { db } from "../db/db.server";
import { client, siteObject } from "../db/clients-schema";
import { estimate } from "../db/estimates-schema";
import {
  hasDuplicateName,
  isOpenEstimateStatus,
  normalizeClientName,
  openDebtMinor,
  type ClientInput,
  type ObjectInput,
} from "./clients";
import {
  listEstimateTotals,
  type EstimateTotalRow,
} from "../estimates/estimate-totals.server";
import { listPaymentTotalsByEstimate } from "../payments/payments.server";
import {
  clientVisibilityCondition,
  filterByVisibleObjects,
  objectVisibilityCondition,
  visibleObjectIds,
} from "../team/visibility";

/**
 * Persistence and ownership for client and object cards.
 *
 * Every read and write is scoped to the owner, so a foreign and a missing id
 * produce the same answer. The estimate text fields are copied when a card is
 * first linked and never rewritten by a later card edit: the card is the
 * source of truth for history and debt, the text is the document snapshot.
 */

export type ClientListItem = {
  id: string;
  name: string;
  phone: string | null;
  note: string;
  nextAction: string;
  estimateCount: number;
  openCount: number;
  debtMinor: number;
  lastEstimateAt: Date | null;
};

export type CardEstimate = {
  id: string;
  title: string;
  number: string | null;
  status: EstimateTotalRow["status"];
  createdAt: Date;
  totalMinor: number;
  objectId: string | null;
  objectName: string | null;
};

export type ClientCard = ClientListItem & {
  estimates: CardEstimate[];
  objects: { id: string; name: string; address: string | null }[];
  similar: { id: string; name: string; phone: string | null }[];
};

export type ObjectListItem = {
  id: string;
  name: string;
  address: string | null;
  clientId: string | null;
  clientName: string | null;
  note: string;
  estimateCount: number;
  openCount: number;
  debtMinor: number;
  lastEstimateAt: Date | null;
};

export type ObjectCard = ObjectListItem & {
  client: { id: string; name: string; phone: string | null } | null;
  estimates: CardEstimate[];
};

type Stats = {
  estimateCount: number;
  openCount: number;
  debtMinor: number;
  lastEstimateAt: Date | null;
};

function emptyStats(): Stats {
  return {
    estimateCount: 0,
    openCount: 0,
    debtMinor: 0,
    lastEstimateAt: null,
  };
}

function statsFor(
  entries: readonly EstimateTotalRow[],
  receivedByEstimate: ReadonlyMap<string, number>,
): Stats {
  const stats = emptyStats();

  stats.estimateCount = entries.length;
  stats.openCount = entries.filter((entry) =>
    isOpenEstimateStatus(entry.status),
  ).length;
  stats.debtMinor = openDebtMinor(
    entries.map((entry) => ({
      ...entry,
      receivedMinor: receivedByEstimate.get(entry.id) ?? 0,
    })),
  );

  for (const entry of entries) {
    if (
      stats.lastEstimateAt === null ||
      entry.createdAt > stats.lastEstimateAt
    ) {
      stats.lastEstimateAt = entry.createdAt;
    }
  }

  return stats;
}

function groupTotals(
  entries: readonly EstimateTotalRow[],
): Map<string, EstimateTotalRow[]> {
  const byCard = new Map<string, EstimateTotalRow[]>();

  for (const entry of entries) {
    if (entry.clientId === null) continue;

    const list = byCard.get(entry.clientId) ?? [];

    list.push(entry);
    byCard.set(entry.clientId, list);
  }

  return byCard;
}

function cardEstimate(entry: EstimateTotalRow): CardEstimate {
  return {
    id: entry.id,
    title: entry.title,
    number: entry.number,
    status: entry.status,
    createdAt: entry.createdAt,
    totalMinor: entry.totalMinor,
    objectId: entry.objectId,
    objectName: entry.objectName,
  };
}

/** Trim and collapse spacing for display; case is preserved. */
function cleanName(value: string): string {
  return value.trim().replace(/\s+/gu, " ");
}

function searchNeedle(search: string | undefined): string {
  return (search ?? "").trim().toLowerCase();
}

/** True only for the owner; a foreign card reads as missing. */
export async function findOwnedClient(userId: string, clientId: string) {
  const visibility = clientVisibilityCondition();
  const [row] = await db
    .select()
    .from(client)
    .where(
      and(
        eq(client.id, clientId),
        eq(client.userId, userId),
        ...(visibility ? [visibility] : []),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function findOwnedObject(userId: string, objectId: string) {
  const visibility = objectVisibilityCondition();
  const [row] = await db
    .select()
    .from(siteObject)
    .where(
      and(
        eq(siteObject.id, objectId),
        eq(siteObject.userId, userId),
        ...(visibility ? [visibility] : []),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function listClients(
  userId: string,
  search = "",
): Promise<ClientListItem[]> {
  const needle = searchNeedle(search);
  const conditions = [eq(client.userId, userId)];
  const visibility = clientVisibilityCondition();

  if (visibility) conditions.push(visibility);

  if (needle.length > 0) {
    const match = or(
      sql`instr(casefold(${client.name}), ${needle}) > 0`,
      sql`instr(casefold(coalesce(${client.phone}, '')), ${needle}) > 0`,
    );

    if (match) conditions.push(match);
  }

  const rows = await db
    .select()
    .from(client)
    .where(and(...conditions))
    .orderBy(asc(client.name), asc(client.id));

  if (rows.length === 0) return [];

  const visible = await visibleObjectIds();
  const [allTotals, receivedByEstimate] = await Promise.all([
    listEstimateTotals(userId),
    listPaymentTotalsByEstimate(userId),
  ]);
  const byClient = groupTotals(filterByVisibleObjects(allTotals, visible));

  return rows.map((row) => {
    const stats = statsFor(byClient.get(row.id) ?? [], receivedByEstimate);

    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      note: row.note,
      nextAction: row.nextAction,
      ...stats,
    };
  });
}

export async function getClientCard(
  userId: string,
  clientId: string,
): Promise<ClientCard | null> {
  const row = await findOwnedClient(userId, clientId);

  if (!row) return null;

  const visible = await visibleObjectIds();
  const objectVisibility = objectVisibilityCondition();
  const [allTotals, objects, allClients, receivedByEstimate] =
    await Promise.all([
      listEstimateTotals(userId),
      db
        .select({
          id: siteObject.id,
          name: siteObject.name,
          address: siteObject.address,
        })
        .from(siteObject)
        .where(
          and(
            eq(siteObject.userId, userId),
            eq(siteObject.clientId, clientId),
            ...(objectVisibility ? [objectVisibility] : []),
          ),
        )
        .orderBy(asc(siteObject.name), asc(siteObject.id)),
      db
        .select({ id: client.id, name: client.name, phone: client.phone })
        .from(client)
        .where(eq(client.userId, userId)),
      listPaymentTotalsByEstimate(userId),
    ]);

  const entries = filterByVisibleObjects(allTotals, visible).filter(
    (entry) => entry.clientId === clientId,
  );
  const key = normalizeClientName(row.name);
  const similar = allClients.filter(
    (entry) => entry.id !== row.id && normalizeClientName(entry.name) === key,
  );

  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    note: row.note,
    nextAction: row.nextAction,
    ...statsFor(entries, receivedByEstimate),
    estimates: entries.map(cardEstimate),
    objects,
    similar,
  };
}

export async function createClient(
  userId: string,
  input: ClientInput,
): Promise<{ id: string; duplicate: boolean }> {
  const name = cleanName(input.name);
  const existing = await db
    .select({ id: client.id, name: client.name })
    .from(client)
    .where(eq(client.userId, userId));
  const duplicate = hasDuplicateName(existing, name);
  const id = randomUUID();

  await db
    .insert(client)
    .values({ id, userId, ...input, name })
    .run();

  return { id, duplicate };
}

export type ClientMutation =
  | { ok: true; duplicate: boolean }
  | { ok: false; reason: "not_found" };

/**
 * Remove a client card. Linked estimates and objects keep their own snapshot
 * of the name and phone; the nullable foreign key is set to null by SQLite.
 */
export async function deleteClient(
  userId: string,
  clientId: string,
): Promise<boolean> {
  const result = await db
    .delete(client)
    .where(and(eq(client.id, clientId), eq(client.userId, userId)))
    .run();

  return result.changes > 0;
}

/**
 * Remove an object card. Estimates keep the address they already copied and
 * lose only the card link.
 */
export async function deleteObject(
  userId: string,
  objectId: string,
): Promise<boolean> {
  const result = await db
    .delete(siteObject)
    .where(and(eq(siteObject.id, objectId), eq(siteObject.userId, userId)))
    .run();

  return result.changes > 0;
}

export async function updateClient(
  userId: string,
  clientId: string,
  input: ClientInput,
): Promise<ClientMutation> {
  const row = await findOwnedClient(userId, clientId);

  if (!row) return { ok: false, reason: "not_found" };

  const name = cleanName(input.name);
  const existing = await db
    .select({ id: client.id, name: client.name })
    .from(client)
    .where(eq(client.userId, userId));
  const duplicate = hasDuplicateName(existing, name, clientId);

  await db
    .update(client)
    .set({
      name,
      phone: input.phone,
      note: input.note,
      nextAction: input.nextAction,
    })
    .where(eq(client.id, clientId))
    .run();

  return { ok: true, duplicate };
}

export type CreateForEstimateResult =
  | { ok: true; id: string; duplicate: boolean }
  | { ok: false; reason: "not_found" };

/**
 * The editor's inline "new client" flow: the card and the estimate link are
 * written in one transaction, so a failed link cannot leave a card nobody
 * selected. A missing or foreign estimate reads as not found.
 */
export async function createClientForEstimate(
  userId: string,
  estimateId: string,
  input: ClientInput,
): Promise<CreateForEstimateResult> {
  const name = cleanName(input.name);
  const existing = await db
    .select({ id: client.id, name: client.name })
    .from(client)
    .where(eq(client.userId, userId));
  const duplicate = hasDuplicateName(existing, name);
  const id = randomUUID();
  let found = false;

  db.transaction((tx) => {
    const [row] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!row) return;

    found = true;
    tx.insert(client)
      .values({ id, userId, ...input, name })
      .run();
    tx.update(estimate)
      .set({ clientId: id, clientName: name, clientPhone: input.phone })
      .where(eq(estimate.id, estimateId))
      .run();
  });

  return found
    ? { ok: true, id, duplicate }
    : { ok: false, reason: "not_found" };
}

/** Pick a card for a document and copy its current values into the snapshot. */
export async function linkEstimateClient(
  userId: string,
  estimateId: string,
  clientId: string | null,
): Promise<boolean> {
  const [row] = await db
    .select({ id: estimate.id })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  if (!row) return false;

  if (clientId === null) {
    await db
      .update(estimate)
      .set({ clientId: null })
      .where(eq(estimate.id, estimateId))
      .run();

    return true;
  }

  const card = await findOwnedClient(userId, clientId);

  if (!card) return false;

  await db
    .update(estimate)
    .set({
      clientId: card.id,
      clientName: card.name,
      clientPhone: card.phone,
    })
    .where(eq(estimate.id, estimateId))
    .run();

  return true;
}

export async function listClientOptions(userId: string) {
  const visibility = clientVisibilityCondition();

  return db
    .select({ id: client.id, name: client.name, phone: client.phone })
    .from(client)
    .where(and(eq(client.userId, userId), ...(visibility ? [visibility] : [])))
    .orderBy(asc(client.name), asc(client.id));
}

export async function listObjects(
  userId: string,
  search = "",
): Promise<ObjectListItem[]> {
  const needle = searchNeedle(search);
  const conditions = [eq(siteObject.userId, userId)];
  const visibility = objectVisibilityCondition();

  if (visibility) conditions.push(visibility);

  if (needle.length > 0) {
    const match = or(
      sql`instr(casefold(${siteObject.name}), ${needle}) > 0`,
      sql`instr(casefold(coalesce(${siteObject.address}, '')), ${needle}) > 0`,
    );

    if (match) conditions.push(match);
  }

  const rows = await db
    .select({
      id: siteObject.id,
      name: siteObject.name,
      address: siteObject.address,
      clientId: siteObject.clientId,
      clientName: client.name,
      note: siteObject.note,
    })
    .from(siteObject)
    .leftJoin(client, eq(client.id, siteObject.clientId))
    .where(and(...conditions))
    .orderBy(asc(siteObject.name), asc(siteObject.id));

  if (rows.length === 0) return [];

  const [allTotals, receivedByEstimate] = await Promise.all([
    listEstimateTotals(userId),
    listPaymentTotalsByEstimate(userId),
  ]);
  const byObject = new Map<string, EstimateTotalRow[]>();

  for (const entry of allTotals) {
    if (entry.objectId === null) continue;

    const list = byObject.get(entry.objectId) ?? [];

    list.push(entry);
    byObject.set(entry.objectId, list);
  }

  return rows.map((row) => ({
    ...row,
    ...statsFor(byObject.get(row.id) ?? [], receivedByEstimate),
  }));
}

export async function getObjectCard(
  userId: string,
  objectId: string,
): Promise<ObjectCard | null> {
  const row = await findOwnedObject(userId, objectId);

  if (!row) return null;

  const [totals, owner, receivedByEstimate] = await Promise.all([
    listEstimateTotals(userId),
    row.clientId === null ? null : findOwnedClient(userId, row.clientId),
    listPaymentTotalsByEstimate(userId),
  ]);

  const entries = totals.filter((entry) => entry.objectId === objectId);

  return {
    id: row.id,
    name: row.name,
    address: row.address,
    clientId: row.clientId,
    clientName: owner?.name ?? null,
    note: row.note,
    ...statsFor(entries, receivedByEstimate),
    client: owner
      ? { id: owner.id, name: owner.name, phone: owner.phone }
      : null,
    estimates: entries.map(cardEstimate),
  };
}

export type ObjectMutation =
  | { ok: true; id: string }
  | { ok: false; reason: "not_found" };

export async function createObject(
  userId: string,
  input: ObjectInput,
): Promise<ObjectMutation> {
  if (input.clientId !== null) {
    const owner = await findOwnedClient(userId, input.clientId);

    if (!owner) return { ok: false, reason: "not_found" };
  }

  const id = randomUUID();

  await db
    .insert(siteObject)
    .values({
      id,
      userId,
      name: cleanName(input.name),
      address: input.address,
      clientId: input.clientId,
      note: input.note,
    })
    .run();

  return { ok: true, id };
}

export async function updateObject(
  userId: string,
  objectId: string,
  input: ObjectInput,
): Promise<ObjectMutation> {
  const row = await findOwnedObject(userId, objectId);

  if (!row) return { ok: false, reason: "not_found" };

  if (input.clientId !== null) {
    const owner = await findOwnedClient(userId, input.clientId);

    if (!owner) return { ok: false, reason: "not_found" };
  }

  await db
    .update(siteObject)
    .set({
      name: cleanName(input.name),
      address: input.address,
      clientId: input.clientId,
      note: input.note,
    })
    .where(eq(siteObject.id, objectId))
    .run();

  return { ok: true, id: objectId };
}

/**
 * The editor's inline "new object" flow. When the form does not name a client,
 * the object inherits the estimate's current client, so a site created from a
 * document lands on the same card as the document.
 */
export async function createObjectForEstimate(
  userId: string,
  estimateId: string,
  input: ObjectInput,
): Promise<ObjectMutation> {
  const [estimateRow] = await db
    .select({ id: estimate.id, clientId: estimate.clientId })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  if (!estimateRow) return { ok: false, reason: "not_found" };

  const clientId = input.clientId ?? estimateRow.clientId;
  const name = cleanName(input.name);
  const id = randomUUID();

  db.transaction((tx) => {
    tx.insert(siteObject)
      .values({
        id,
        userId,
        name,
        address: input.address,
        clientId,
        note: input.note,
      })
      .run();
    tx.update(estimate)
      .set({ objectId: id, objectName: name, address: input.address })
      .where(eq(estimate.id, estimateId))
      .run();
  });

  return { ok: true, id };
}

export async function linkEstimateObject(
  userId: string,
  estimateId: string,
  objectId: string | null,
): Promise<boolean> {
  const [row] = await db
    .select({ id: estimate.id })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  if (!row) return false;

  if (objectId === null) {
    await db
      .update(estimate)
      .set({ objectId: null })
      .where(eq(estimate.id, estimateId))
      .run();

    return true;
  }

  const card = await findOwnedObject(userId, objectId);

  if (!card) return false;

  await db
    .update(estimate)
    .set({
      objectId: card.id,
      objectName: card.name,
      address: card.address,
    })
    .where(eq(estimate.id, estimateId))
    .run();

  return true;
}

export async function listObjectOptions(userId: string) {
  const visibility = objectVisibilityCondition();

  return db
    .select({
      id: siteObject.id,
      name: siteObject.name,
      address: siteObject.address,
      clientId: siteObject.clientId,
    })
    .from(siteObject)
    .where(
      and(eq(siteObject.userId, userId), ...(visibility ? [visibility] : [])),
    )
    .orderBy(asc(siteObject.name), asc(siteObject.id));
}
