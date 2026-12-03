import { and, eq, sql, type SQL } from "drizzle-orm";

import { client, siteObject } from "../db/clients-schema";
import { estimate } from "../db/estimates-schema";
import { db } from "../db/db.server";
import { objectAssignment } from "../db/team-schema";
import { currentWorkspace, type Workspace } from "./workspace-context.server";

/**
 * The SQL fragments that narrow an owner-scoped query to what a member may
 * see. They read the request-scoped workspace, so an existing function that
 * already scopes by owner needs one extra condition and no new parameter; a
 * unit test without a workspace keeps the owner view it always had.
 *
 * A member sees an estimate when it belongs to an assigned object or the
 * member created it. An object, a client and their estimates are therefore
 * invisible until the owner grants the object — the foreign and missing cases
 * stay the same 404.
 */

export function estimateVisibilityCondition(
  workspace: Workspace | null = currentWorkspace(),
): SQL | null {
  if (!workspace || workspace.role === "owner") return null;

  return sql`(
    ${estimate.createdByUserId} = ${workspace.actorId}
    or exists (
      select 1 from ${objectAssignment}
      where ${objectAssignment.ownerId} = ${workspace.ownerId}
        and ${objectAssignment.memberUserId} = ${workspace.actorId}
        and ${objectAssignment.objectId} = ${estimate.objectId}
    )
  )`;
}

export function objectVisibilityCondition(
  workspace: Workspace | null = currentWorkspace(),
): SQL | null {
  if (!workspace || workspace.role === "owner") return null;

  return sql`exists (
    select 1 from ${objectAssignment}
    where ${objectAssignment.ownerId} = ${workspace.ownerId}
      and ${objectAssignment.memberUserId} = ${workspace.actorId}
      and ${objectAssignment.objectId} = ${siteObject.id}
  )`;
}

/**
 * A client is visible through an assigned object. A card that only has an
 * unassigned estimate or an estimate the member created stays out of the
 * assigned list until the owner grants the object.
 */
export function clientVisibilityCondition(
  workspace: Workspace | null = currentWorkspace(),
): SQL | null {
  if (!workspace || workspace.role === "owner") return null;

  return sql`exists (
    select 1 from ${objectAssignment}
    join ${siteObject} on ${siteObject.id} = ${objectAssignment.objectId}
    where ${objectAssignment.ownerId} = ${workspace.ownerId}
      and ${objectAssignment.memberUserId} = ${workspace.actorId}
      and ${siteObject.clientId} = ${client.id}
  )`;
}

/** The assigned object ids, for filtering rows already loaded in memory. */
export async function visibleObjectIds(
  workspace: Workspace | null = currentWorkspace(),
): Promise<Set<string> | null> {
  if (!workspace || workspace.role === "owner") return null;

  const rows = await db
    .select({ objectId: objectAssignment.objectId })
    .from(objectAssignment)
    .where(
      and(
        eq(objectAssignment.ownerId, workspace.ownerId),
        eq(objectAssignment.memberUserId, workspace.actorId),
      ),
    );

  return new Set(rows.map((row) => row.objectId));
}

/** Keeps a loaded card's history inside the assigned objects. */
export function filterByVisibleObjects<T extends { objectId: string | null }>(
  entries: readonly T[],
  visible: ReadonlySet<string> | null,
): T[] {
  if (!visible) return [...entries];

  return entries.filter(
    (entry) => entry.objectId !== null && visible.has(entry.objectId),
  );
}
