import type { Entitlements } from "../billing/entitlements";

/**
 * Team and roles: the one permission matrix the server, the navigation and the
 * tests read, plus the seat arithmetic that turns the capability map's
 * `limits.users` into "can this invitation exist?".
 *
 * A role never grants money or settings to anyone but the owner. An estimator
 * works with estimates and the price list inside the objects assigned to them;
 * a foreman works with estimates inside those objects and never sees the price
 * list. Both are scoped to assigned objects, so an unassigned estimate and a
 * missing one answer the same 404.
 */

export const TEAM_ROLES = ["owner", "estimator", "foreman"] as const;

export type TeamRole = (typeof TEAM_ROLES)[number];

/** The roles that can appear in an invitation; the owner is the account. */
export const INVITABLE_ROLES = ["estimator", "foreman"] as const;

export type InvitableRole = (typeof INVITABLE_ROLES)[number];

/** How much of a resource a role may see. */
export type AccessScope = "all" | "assigned" | "none";

export type TeamPermissions = {
  estimates: AccessScope;
  priceList: AccessScope;
  clients: AccessScope;
  objects: AccessScope;
  /** Cost price, margin, payments, invoices and acts. Owner only. */
  money: boolean;
  /** Account, billing, binding, profile, public page and team management. */
  settings: boolean;
  team: boolean;
};

const OWNER_PERMISSIONS: TeamPermissions = {
  estimates: "all",
  priceList: "all",
  clients: "all",
  objects: "all",
  money: true,
  settings: true,
  team: true,
};

const ESTIMATOR_PERMISSIONS: TeamPermissions = {
  estimates: "assigned",
  priceList: "all",
  clients: "assigned",
  objects: "assigned",
  money: false,
  settings: false,
  team: false,
};

const FOREMAN_PERMISSIONS: TeamPermissions = {
  estimates: "assigned",
  priceList: "none",
  clients: "assigned",
  objects: "assigned",
  money: false,
  settings: false,
  team: false,
};

/** The matrix. An unknown role is refused rather than guessed. */
export function teamPermissions(role: TeamRole): TeamPermissions {
  switch (role) {
    case "owner":
      return { ...OWNER_PERMISSIONS };
    case "estimator":
      return { ...ESTIMATOR_PERMISSIONS };
    case "foreman":
      return { ...FOREMAN_PERMISSIONS };
  }
}

export function isTeamRole(value: unknown): value is TeamRole {
  return (
    typeof value === "string" &&
    (TEAM_ROLES as readonly string[]).includes(value)
  );
}

export function isInvitableRole(value: unknown): value is InvitableRole {
  return (
    typeof value === "string" &&
    (INVITABLE_ROLES as readonly string[]).includes(value)
  );
}

export function teamRoleLabel(role: TeamRole): string {
  switch (role) {
    case "owner":
      return "Владелец";
    case "estimator":
      return "Сметчик";
    case "foreman":
      return "Прораб";
  }
}

export function invitableRoleLabel(role: InvitableRole): string {
  return teamRoleLabel(role);
}

/** The role description the invite form shows under each option. */
export function invitableRoleHint(role: InvitableRole): string {
  switch (role) {
    case "estimator":
      return "Сметы, прайс и клиенты назначенных объектов. Без маржи, оплат и настроек.";
    case "foreman":
      return "Сметы и клиенты назначенных объектов. Без прайса, маржи, оплат и настроек.";
  }
}

/**
 * Whether the capability map includes the team feature at all. The owner's
 * own tier decides it; a member never grants their team a second opinion.
 */
export function teamFeatureEnabled(entitlements: Entitlements): boolean {
  return entitlements.features.teamRoles;
}

/** A seat is the owner plus every active member; pending invites reserve one. */
export type SeatUsage = {
  /** Members plus pending invitations; the owner is added by the caller. */
  others: number;
  limit: number;
  used: number;
  remaining: number;
};

export function seatUsage(
  entitlements: Entitlements,
  activeMembers: number,
  pendingInvitations: number,
): SeatUsage {
  const limit = entitlements.limits.users;
  const others = Math.max(0, activeMembers) + Math.max(0, pendingInvitations);
  const used = 1 + others;

  return { others, limit, used, remaining: Math.max(0, limit - used) };
}

export function canInviteSeat(usage: SeatUsage): boolean {
  return usage.used < usage.limit;
}

/**
 * Whether a member already occupies a seat and may simply accept. The owner is
 * one seat; an invitation that turns into a member does not add one when it
 * was already reserved among pending invites.
 */
export function canAcceptSeat(
  entitlements: Entitlements,
  activeMembers: number,
): boolean {
  return 1 + activeMembers + 1 <= entitlements.limits.users;
}

export type InvitationState = "pending" | "accepted" | "revoked" | "expired";

/** The one derived state of an invitation; the clock is passed in. */
export function invitationState(
  invitation: {
    acceptedAt: Date | null;
    revokedAt: Date | null;
    expiresAt: Date;
  },
  now: Date,
): InvitationState {
  if (invitation.revokedAt) return "revoked";
  if (invitation.acceptedAt) return "accepted";
  if (invitation.expiresAt.getTime() <= now.getTime()) return "expired";
  return "pending";
}

export function invitationStateLabel(state: InvitationState): string {
  switch (state) {
    case "pending":
      return "Ждёт принятия";
    case "accepted":
      return "Принято";
    case "revoked":
      return "Отозвано";
    case "expired":
      return "Истекло";
  }
}

/**
 * The owner can never be removed, demoted or leave the workspace they own.
 * This is the guard every member mutation and the UI read.
 */
export function canRemoveMember(input: {
  ownerId: string;
  actorRole: TeamRole;
  targetUserId: string;
}): boolean {
  return input.actorRole === "owner" && input.targetUserId !== input.ownerId;
}

export function canChangeMemberRole(input: {
  ownerId: string;
  actorRole: TeamRole;
  targetUserId: string;
  role: unknown;
}): boolean {
  return canRemoveMember(input) && isInvitableRole(input.role);
}
