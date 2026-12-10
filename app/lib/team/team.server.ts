import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import type { Entitlements } from "../billing/entitlements";
import { db } from "../db/db.server";
import { client, siteObject } from "../db/clients-schema";
import { estimate } from "../db/estimates-schema";
import { user } from "../db/schema";
import {
  objectAssignment,
  teamActivity,
  teamInvitation,
  teamMember,
} from "../db/team-schema";
import {
  canAcceptSeat,
  canChangeMemberRole,
  canInviteSeat,
  invitationState,
  isInvitableRole,
  seatUsage,
  teamFeatureEnabled,
  teamPermissions,
  type InvitableRole,
  type InvitationState,
  type SeatUsage,
  type TeamRole,
} from "./team";
import {
  currentWorkspace,
  ownerWorkspace,
  type Workspace,
} from "./workspace-context.server";

/**
 * Persistence and policy for the team: invitations, memberships, object
 * grants and the journal.
 *
 * The owner is the account, not a row, so ownership cannot be handed away or
 * removed by accident. Every invitation is addressed to an email and can only
 * be accepted by an account with that email; the signed link is reconstructible
 * from the row id, so the owner can copy it again without storing a secret.
 */

export const INVITE_TTL_DAYS = 7;
const INVITE_ID_BYTES = 9;
const DAY_MS = 24 * 60 * 60 * 1000;

export type TeamMemberView = {
  memberId: string;
  userId: string;
  role: InvitableRole;
  name: string;
  email: string;
  createdAt: Date;
  objectIds: string[];
};

export type TeamInvitationView = {
  id: string;
  email: string;
  role: InvitableRole;
  state: InvitationState;
  createdAt: Date;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  url: string;
};

export type TeamActivityView = {
  id: string;
  action: string;
  subjectType: string;
  subjectId: string | null;
  actorName: string | null;
  createdAt: Date;
};

export type TeamOverview = {
  entitlements: Entitlements;
  seats: SeatUsage;
  members: TeamMemberView[];
  invitations: TeamInvitationView[];
  activity: TeamActivityView[];
};

export type InviteFailure =
  | "not_entitled"
  | "seat_limit"
  | "invalid_email"
  | "invalid_role"
  | "self"
  | "already_member"
  | "already_invited"
  | "already_in_team";

export type InviteResult =
  | { ok: true; invitation: TeamInvitationView }
  | { ok: false; reason: InviteFailure };

function inviteSecret(): string {
  return (
    process.env.TEAM_INVITE_SECRET ??
    process.env.SHARE_LINK_SECRET ??
    process.env.BETTER_AUTH_SECRET ??
    "smeta-dev-team-invite"
  );
}

function signature(id: string, secret: string): string {
  return createHmac("sha256", secret)
    .update("team-invite:" + id)
    .digest("base64url");
}

/**
 * The link token is `v1.<id>.<HMAC>`. The signature makes a guessed id
 * useless; the id lets the owner re-copy the same pending link from the page.
 */
export function signInviteToken(id: string, secret = inviteSecret()): string {
  return "v1." + id + "." + signature(id, secret);
}

export function parseInviteToken(
  token: string,
  secret = inviteSecret(),
): string | null {
  const parts = token.split(".");

  if (parts.length !== 3 || parts[0] !== "v1") return null;

  const [, id, supplied] = parts;

  if (!id || !supplied) return null;

  const expected = signature(id, secret);
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);

  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  return id;
}

export function inviteUrl(id: string): string {
  return "/team/join/" + signInviteToken(id);
}

/** The same id a link would carry, stored only as a search-free primary key. */
function newInviteId(): string {
  return randomBytes(INVITE_ID_BYTES).toString("base64url");
}

export function normalizeInviteEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidInviteEmail(value: string): boolean {
  const email = normalizeInviteEmail(value);

  return (
    email.length > 0 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

function toRole(value: string): InvitableRole | null {
  return isInvitableRole(value) ? value : null;
}

/** Resolve the signed-in account to the workspace it acts in. */
export async function getWorkspace(actorId: string): Promise<Workspace> {
  const [member] = await db
    .select({
      id: teamMember.id,
      ownerId: teamMember.ownerId,
      role: teamMember.role,
    })
    .from(teamMember)
    .where(eq(teamMember.userId, actorId))
    .limit(1);

  if (!member) return ownerWorkspace(actorId);

  // An unrecognised stored role fails closed to the narrowest role.
  const role: TeamRole = toRole(member.role) ?? "foreman";

  return {
    ownerId: member.ownerId,
    actorId,
    role,
    permissions: teamPermissions(role),
    memberId: member.id,
  };
}

async function countMembers(ownerId: string): Promise<number> {
  const [row] = await db
    .select({ value: sql<number>`count(*)` })
    .from(teamMember)
    .where(eq(teamMember.ownerId, ownerId));

  return row?.value ?? 0;
}

async function countPendingInvitations(
  ownerId: string,
  now: Date,
): Promise<number> {
  const [row] = await db
    .select({ value: sql<number>`count(*)` })
    .from(teamInvitation)
    .where(
      and(
        eq(teamInvitation.ownerId, ownerId),
        isNull(teamInvitation.acceptedAt),
        isNull(teamInvitation.revokedAt),
        sql`${teamInvitation.expiresAt} > ${now.getTime()}`,
      ),
    );

  return row?.value ?? 0;
}

type ActivityWriter = {
  insert: (table: typeof teamActivity) => {
    values: (row: typeof teamActivity.$inferInsert) => { run: () => unknown };
  };
};

/** One append-only journal row. Callers pass the transaction when atomic. */
export function recordTeamActivity(
  writer: ActivityWriter,
  input: {
    ownerId: string;
    actorUserId: string | null;
    action: string;
    subjectType: string;
    subjectId: string | null;
    at?: Date;
  },
): void {
  writer
    .insert(teamActivity)
    .values({
      id: randomUUID(),
      ownerId: input.ownerId,
      actorUserId: input.actorUserId,
      action: input.action,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      ...(input.at ? { createdAt: input.at } : {}),
    })
    .run();
}

function invitationView(
  row: typeof teamInvitation.$inferSelect,
  now: Date,
): TeamInvitationView {
  const role = toRole(row.role) ?? "foreman";

  return {
    id: row.id,
    email: row.email,
    role,
    state: invitationState(row, now),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    acceptedAt: row.acceptedAt,
    revokedAt: row.revokedAt,
    url: inviteUrl(row.id),
  };
}

/** Everything the team page renders, scoped to one owner. */
export async function getTeamOverview(
  ownerId: string,
  now: Date = new Date(),
): Promise<TeamOverview> {
  const [
    entitlements,
    memberRows,
    invitationRows,
    assignmentRows,
    activityRows,
  ] = await Promise.all([
    getEntitlements(ownerId, now),
    db
      .select({
        memberId: teamMember.id,
        userId: teamMember.userId,
        role: teamMember.role,
        createdAt: teamMember.createdAt,
        name: user.name,
        email: user.email,
      })
      .from(teamMember)
      .innerJoin(user, eq(user.id, teamMember.userId))
      .where(eq(teamMember.ownerId, ownerId))
      .orderBy(asc(teamMember.createdAt), asc(teamMember.id)),
    db
      .select()
      .from(teamInvitation)
      .where(eq(teamInvitation.ownerId, ownerId))
      .orderBy(desc(teamInvitation.createdAt), desc(teamInvitation.id)),
    db
      .select({
        memberUserId: objectAssignment.memberUserId,
        objectId: objectAssignment.objectId,
      })
      .from(objectAssignment)
      .where(eq(objectAssignment.ownerId, ownerId)),
    db
      .select({
        id: teamActivity.id,
        action: teamActivity.action,
        subjectType: teamActivity.subjectType,
        subjectId: teamActivity.subjectId,
        createdAt: teamActivity.createdAt,
        actorName: user.name,
      })
      .from(teamActivity)
      .leftJoin(user, eq(user.id, teamActivity.actorUserId))
      .where(eq(teamActivity.ownerId, ownerId))
      .orderBy(desc(teamActivity.createdAt), desc(teamActivity.id))
      .limit(50),
  ]);

  const byMember = new Map<string, string[]>();

  for (const row of assignmentRows) {
    const list = byMember.get(row.memberUserId) ?? [];
    list.push(row.objectId);
    byMember.set(row.memberUserId, list);
  }

  const members = memberRows.map((row) => ({
    memberId: row.memberId,
    userId: row.userId,
    role: toRole(row.role) ?? "foreman",
    name: row.name,
    email: row.email,
    createdAt: row.createdAt,
    objectIds: byMember.get(row.userId) ?? [],
  }));

  const invitations = invitationRows.map((row) => invitationView(row, now));
  const pending = invitations.filter((row) => row.state === "pending").length;

  return {
    entitlements,
    seats: seatUsage(entitlements, members.length, pending),
    members,
    invitations,
    activity: activityRows,
  };
}

/** Members whose seat is active; pending invitations are counted apart. */
export async function listTeamMembers(ownerId: string) {
  return db
    .select({
      memberId: teamMember.id,
      userId: teamMember.userId,
      role: teamMember.role,
      createdAt: teamMember.createdAt,
      name: user.name,
      email: user.email,
    })
    .from(teamMember)
    .innerJoin(user, eq(user.id, teamMember.userId))
    .where(eq(teamMember.ownerId, ownerId))
    .orderBy(asc(teamMember.createdAt), asc(teamMember.id));
}

/**
 * Invite one address. The capability map decides whether the feature exists
 * and `limits.users` decides whether a seat is free; a pending invitation
 * reserves the seat so two invites cannot both be accepted into a full team.
 */
export async function inviteTeamMember(input: {
  ownerId: string;
  actorId: string;
  email: string;
  role: string;
  now?: Date;
}): Promise<InviteResult> {
  const now = input.now ?? new Date();
  const email = normalizeInviteEmail(input.email);

  if (!isValidInviteEmail(email)) {
    return { ok: false, reason: "invalid_email" };
  }

  if (!isInvitableRole(input.role)) {
    return { ok: false, reason: "invalid_role" };
  }

  const entitlements = await getEntitlements(input.ownerId, now);

  if (!teamFeatureEnabled(entitlements)) {
    return { ok: false, reason: "not_entitled" };
  }

  const [owner] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, input.ownerId))
    .limit(1);

  if (!owner || normalizeInviteEmail(owner.email) === email) {
    return { ok: false, reason: "self" };
  }

  const [account] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);

  if (account) {
    const [membership] = await db
      .select({ ownerId: teamMember.ownerId })
      .from(teamMember)
      .where(eq(teamMember.userId, account.id))
      .limit(1);

    if (membership?.ownerId === input.ownerId) {
      return { ok: false, reason: "already_member" };
    }

    if (membership) {
      return { ok: false, reason: "already_in_team" };
    }
  }

  const [existing] = await db
    .select()
    .from(teamInvitation)
    .where(
      and(
        eq(teamInvitation.ownerId, input.ownerId),
        eq(teamInvitation.email, email),
        isNull(teamInvitation.acceptedAt),
        isNull(teamInvitation.revokedAt),
      ),
    )
    .orderBy(desc(teamInvitation.createdAt), desc(teamInvitation.id))
    .limit(1);

  if (existing && invitationState(existing, now) === "pending") {
    return { ok: false, reason: "already_invited" };
  }

  const [memberCount, pendingCount] = await Promise.all([
    countMembers(input.ownerId),
    countPendingInvitations(input.ownerId, now),
  ]);

  if (!canInviteSeat(seatUsage(entitlements, memberCount, pendingCount))) {
    return { ok: false, reason: "seat_limit" };
  }

  const id = newInviteId();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_DAYS * DAY_MS);
  let created: typeof teamInvitation.$inferSelect | undefined;

  db.transaction((tx) => {
    const [row] = tx
      .insert(teamInvitation)
      .values({
        id,
        ownerId: input.ownerId,
        email,
        role: input.role,
        createdBy: input.actorId,
        expiresAt,
        createdAt: now,
      })
      .returning()
      .all();

    created = row;
    recordTeamActivity(tx, {
      ownerId: input.ownerId,
      actorUserId: input.actorId,
      action: "invitation.created",
      subjectType: "invitation",
      subjectId: id,
      at: now,
    });
  });

  if (!created) return { ok: false, reason: "invalid_email" };

  return { ok: true, invitation: invitationView(created, now) };
}

export async function revokeTeamInvitation(input: {
  ownerId: string;
  actorId: string;
  invitationId: string;
  now?: Date;
}): Promise<boolean> {
  const now = input.now ?? new Date();
  const [row] = await db
    .select()
    .from(teamInvitation)
    .where(
      and(
        eq(teamInvitation.id, input.invitationId),
        eq(teamInvitation.ownerId, input.ownerId),
      ),
    )
    .limit(1);

  if (!row || invitationState(row, now) !== "pending") return false;

  db.transaction((tx) => {
    tx.update(teamInvitation)
      .set({ revokedAt: now })
      .where(eq(teamInvitation.id, row.id))
      .run();
    recordTeamActivity(tx, {
      ownerId: input.ownerId,
      actorUserId: input.actorId,
      action: "invitation.revoked",
      subjectType: "invitation",
      subjectId: row.id,
      at: now,
    });
  });

  return true;
}

export type InvitationForJoin = {
  id: string;
  email: string;
  role: InvitableRole;
  state: InvitationState;
  expiresAt: Date;
  ownerName: string;
};

/** The public join page reads only what it needs and never the token. */
export async function findInvitationByToken(
  token: string,
  now: Date = new Date(),
): Promise<InvitationForJoin | null> {
  const id = parseInviteToken(token);

  if (!id) return null;

  const [row] = await db
    .select({
      id: teamInvitation.id,
      email: teamInvitation.email,
      role: teamInvitation.role,
      acceptedAt: teamInvitation.acceptedAt,
      revokedAt: teamInvitation.revokedAt,
      expiresAt: teamInvitation.expiresAt,
      ownerName: user.name,
    })
    .from(teamInvitation)
    .innerJoin(user, eq(user.id, teamInvitation.ownerId))
    .where(eq(teamInvitation.id, id))
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    email: row.email,
    role: toRole(row.role) ?? "foreman",
    state: invitationState(row, now),
    expiresAt: row.expiresAt,
    ownerName: row.ownerName,
  };
}

export type AcceptFailure =
  | "not_found"
  | "email_mismatch"
  | "not_entitled"
  | "seat_limit"
  | "already_in_team"
  | "not_pending";

export type AcceptResult =
  | { ok: true; ownerId: string; role: InvitableRole; alreadyMember: boolean }
  | { ok: false; reason: AcceptFailure };

/**
 * Accept one invitation for the signed-in account. A new account and an
 * existing one take the same path; the email on the invitation is the proof
 * that the link was meant for this account.
 */
export async function acceptTeamInvitation(input: {
  token: string;
  userId: string;
  userEmail: string;
  now?: Date;
}): Promise<AcceptResult> {
  const now = input.now ?? new Date();
  const id = parseInviteToken(input.token);

  if (!id) return { ok: false, reason: "not_found" };

  const [row] = await db
    .select()
    .from(teamInvitation)
    .where(eq(teamInvitation.id, id))
    .limit(1);

  if (!row) return { ok: false, reason: "not_found" };

  if (
    normalizeInviteEmail(row.email) !== normalizeInviteEmail(input.userEmail)
  ) {
    return { ok: false, reason: "email_mismatch" };
  }

  if (invitationState(row, now) !== "pending") {
    if (row.acceptedByUserId === input.userId) {
      const role = toRole(row.role) ?? "foreman";
      const [membership] = await db
        .select({ ownerId: teamMember.ownerId })
        .from(teamMember)
        .where(eq(teamMember.userId, input.userId))
        .limit(1);

      if (membership?.ownerId === row.ownerId) {
        return { ok: true, ownerId: row.ownerId, role, alreadyMember: true };
      }
    }

    return { ok: false, reason: "not_pending" };
  }

  const entitlements = await getEntitlements(row.ownerId, now);

  if (!teamFeatureEnabled(entitlements)) {
    return { ok: false, reason: "not_entitled" };
  }

  const [membership] = await db
    .select({ ownerId: teamMember.ownerId })
    .from(teamMember)
    .where(eq(teamMember.userId, input.userId))
    .limit(1);

  if (membership) {
    return {
      ok: false,
      reason:
        membership.ownerId === row.ownerId ? "not_pending" : "already_in_team",
    };
  }

  const memberCount = await countMembers(row.ownerId);

  if (!canAcceptSeat(entitlements, memberCount)) {
    return { ok: false, reason: "seat_limit" };
  }

  const role = toRole(row.role) ?? "foreman";

  db.transaction((tx) => {
    tx.insert(teamMember)
      .values({
        id: randomUUID(),
        ownerId: row.ownerId,
        userId: input.userId,
        role,
        invitedBy: row.createdBy,
        createdAt: now,
      })
      .run();
    tx.update(teamInvitation)
      .set({ acceptedAt: now, acceptedByUserId: input.userId })
      .where(eq(teamInvitation.id, row.id))
      .run();
    recordTeamActivity(tx, {
      ownerId: row.ownerId,
      actorUserId: input.userId,
      action: "invitation.accepted",
      subjectType: "member",
      subjectId: input.userId,
      at: now,
    });
  });

  return { ok: true, ownerId: row.ownerId, role, alreadyMember: false };
}

export async function removeTeamMember(input: {
  ownerId: string;
  actorId: string;
  actorRole: TeamRole;
  userId: string;
  now?: Date;
}): Promise<boolean> {
  if (
    !canChangeMemberRole({
      ownerId: input.ownerId,
      actorRole: input.actorRole,
      targetUserId: input.userId,
      role: "foreman",
    })
  ) {
    return false;
  }

  const [row] = await db
    .select({ id: teamMember.id })
    .from(teamMember)
    .where(
      and(
        eq(teamMember.ownerId, input.ownerId),
        eq(teamMember.userId, input.userId),
      ),
    )
    .limit(1);

  if (!row) return false;

  const now = input.now ?? new Date();

  db.transaction((tx) => {
    tx.delete(objectAssignment)
      .where(
        and(
          eq(objectAssignment.ownerId, input.ownerId),
          eq(objectAssignment.memberUserId, input.userId),
        ),
      )
      .run();
    tx.delete(teamMember).where(eq(teamMember.id, row.id)).run();
    recordTeamActivity(tx, {
      ownerId: input.ownerId,
      actorUserId: input.actorId,
      action: "member.removed",
      subjectType: "member",
      subjectId: input.userId,
      at: now,
    });
  });

  return true;
}

/**
 * A member's own exit. The owner's removeTeamMember needs the owner as actor;
 * this one is identified by the member alone and clears the same assignments,
 * so a person can always leave a workspace without asking the owner.
 */
export async function leaveTeam(
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const [row] = await db
    .select({ id: teamMember.id, ownerId: teamMember.ownerId })
    .from(teamMember)
    .where(eq(teamMember.userId, userId))
    .limit(1);

  if (!row) return false;

  db.transaction((tx) => {
    tx.delete(objectAssignment)
      .where(
        and(
          eq(objectAssignment.ownerId, row.ownerId),
          eq(objectAssignment.memberUserId, userId),
        ),
      )
      .run();
    tx.delete(teamMember).where(eq(teamMember.id, row.id)).run();
    recordTeamActivity(tx, {
      ownerId: row.ownerId,
      actorUserId: userId,
      action: "member.removed",
      subjectType: "member",
      subjectId: userId,
      at: now,
    });
  });

  return true;
}

export async function changeTeamMemberRole(input: {
  ownerId: string;
  actorId: string;
  actorRole: TeamRole;
  userId: string;
  role: string;
  now?: Date;
}): Promise<boolean> {
  if (
    !canChangeMemberRole({
      ownerId: input.ownerId,
      actorRole: input.actorRole,
      targetUserId: input.userId,
      role: input.role,
    }) ||
    !isInvitableRole(input.role)
  ) {
    return false;
  }

  const [row] = await db
    .select({ id: teamMember.id })
    .from(teamMember)
    .where(
      and(
        eq(teamMember.ownerId, input.ownerId),
        eq(teamMember.userId, input.userId),
      ),
    )
    .limit(1);

  if (!row) return false;

  const now = input.now ?? new Date();

  db.transaction((tx) => {
    tx.update(teamMember)
      .set({ role: input.role })
      .where(eq(teamMember.id, row.id))
      .run();
    recordTeamActivity(tx, {
      ownerId: input.ownerId,
      actorUserId: input.actorId,
      action: "member.role_changed",
      subjectType: "member",
      subjectId: input.userId,
      at: now,
    });
  });

  return true;
}

/** Replace one member's object grants in a single transaction. */
export async function setMemberObjects(input: {
  ownerId: string;
  actorId: string;
  userId: string;
  objectIds: readonly string[];
  now?: Date;
}): Promise<boolean> {
  const [row] = await db
    .select({ id: teamMember.id })
    .from(teamMember)
    .where(
      and(
        eq(teamMember.ownerId, input.ownerId),
        eq(teamMember.userId, input.userId),
      ),
    )
    .limit(1);

  if (!row) return false;

  const unique = [...new Set(input.objectIds)];
  const owned =
    unique.length === 0
      ? []
      : await db
          .select({ id: siteObject.id })
          .from(siteObject)
          .where(
            and(
              eq(siteObject.userId, input.ownerId),
              inArray(siteObject.id, unique),
            ),
          );

  if (owned.length !== unique.length) return false;

  const now = input.now ?? new Date();

  db.transaction((tx) => {
    tx.delete(objectAssignment)
      .where(
        and(
          eq(objectAssignment.ownerId, input.ownerId),
          eq(objectAssignment.memberUserId, input.userId),
        ),
      )
      .run();

    for (const objectId of unique) {
      tx.insert(objectAssignment)
        .values({
          id: randomUUID(),
          ownerId: input.ownerId,
          memberUserId: input.userId,
          objectId,
          createdAt: now,
        })
        .run();
    }

    recordTeamActivity(tx, {
      ownerId: input.ownerId,
      actorUserId: input.actorId,
      action: "member.objects_changed",
      subjectType: "member",
      subjectId: input.userId,
      at: now,
    });
  });

  return true;
}

/** All objects the team page offers for assignment, owner-scoped. */
export async function listAssignableObjects(ownerId: string) {
  return db
    .select({ id: siteObject.id, name: siteObject.name })
    .from(siteObject)
    .where(eq(siteObject.userId, ownerId))
    .orderBy(asc(siteObject.name), asc(siteObject.id));
}

/**
 * The account to record as the creator of a new row: the member acting in the
 * owner's workspace, or null when the owner creates it. A unit test outside a
 * request gets null, which is the owner.
 */
export function creatorForWorkspace(ownerId: string): string | null {
  const workspace = currentWorkspace();

  return workspace &&
    workspace.role !== "owner" &&
    workspace.ownerId === ownerId
    ? workspace.actorId
    : null;
}

/** Null for the owner; a member gets the object ids they may see. */
export async function memberObjectIds(
  workspace: Workspace,
): Promise<string[] | null> {
  if (workspace.role === "owner") return null;

  const rows = await db
    .select({ objectId: objectAssignment.objectId })
    .from(objectAssignment)
    .where(
      and(
        eq(objectAssignment.ownerId, workspace.ownerId),
        eq(objectAssignment.memberUserId, workspace.actorId),
      ),
    );

  return rows.map((row) => row.objectId);
}

/** True for the owner, an assigned object, or an estimate the member made. */
export async function canAccessEstimate(
  workspace: Workspace,
  estimateId: string,
): Promise<boolean> {
  if (workspace.role === "owner") {
    const [row] = await db
      .select({ id: estimate.id })
      .from(estimate)
      .where(
        and(
          eq(estimate.id, estimateId),
          eq(estimate.userId, workspace.ownerId),
        ),
      )
      .limit(1);

    return Boolean(row);
  }

  const [row] = await db
    .select({
      id: estimate.id,
      objectId: estimate.objectId,
      createdBy: estimate.createdByUserId,
    })
    .from(estimate)
    .where(
      and(
        eq(estimate.id, estimateId),
        eq(estimate.userId, workspace.ownerId),
        or(
          eq(estimate.createdByUserId, workspace.actorId),
          sql`exists (
            select 1 from ${objectAssignment}
            where ${objectAssignment.ownerId} = ${workspace.ownerId}
              and ${objectAssignment.memberUserId} = ${workspace.actorId}
              and ${objectAssignment.objectId} = ${estimate.objectId}
          )`,
        ),
      ),
    )
    .limit(1);

  return Boolean(row);
}

export async function canAccessObject(
  workspace: Workspace,
  objectId: string,
): Promise<boolean> {
  if (workspace.role === "owner") {
    const [row] = await db
      .select({ id: siteObject.id })
      .from(siteObject)
      .where(
        and(
          eq(siteObject.id, objectId),
          eq(siteObject.userId, workspace.ownerId),
        ),
      )
      .limit(1);

    return Boolean(row);
  }

  const [row] = await db
    .select({ id: objectAssignment.id })
    .from(objectAssignment)
    .innerJoin(siteObject, eq(siteObject.id, objectAssignment.objectId))
    .where(
      and(
        eq(objectAssignment.ownerId, workspace.ownerId),
        eq(objectAssignment.memberUserId, workspace.actorId),
        eq(objectAssignment.objectId, objectId),
        eq(siteObject.userId, workspace.ownerId),
      ),
    )
    .limit(1);

  return Boolean(row);
}

/**
 * A client is visible when it owns an object assigned to the member. An
 * estimate created by the member without an object does not widen this list.
 */
export async function canAccessClient(
  workspace: Workspace,
  clientId: string,
): Promise<boolean> {
  if (workspace.role === "owner") {
    const [row] = await db
      .select({ id: client.id })
      .from(client)
      .where(and(eq(client.id, clientId), eq(client.userId, workspace.ownerId)))
      .limit(1);

    return Boolean(row);
  }

  const [row] = await db
    .select({ id: objectAssignment.id })
    .from(objectAssignment)
    .innerJoin(siteObject, eq(siteObject.id, objectAssignment.objectId))
    .where(
      and(
        eq(objectAssignment.ownerId, workspace.ownerId),
        eq(objectAssignment.memberUserId, workspace.actorId),
        eq(siteObject.clientId, clientId),
        eq(siteObject.userId, workspace.ownerId),
      ),
    )
    .limit(1);

  return Boolean(row);
}
