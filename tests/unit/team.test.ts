import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  entitlementsForTier,
  freeEntitlements,
  type Entitlements,
} from "../../app/lib/billing/entitlements";
import {
  canAcceptSeat,
  canChangeMemberRole,
  canInviteSeat,
  canRemoveMember,
  invitationState,
  invitationStateLabel,
  isInvitableRole,
  isTeamRole,
  seatUsage,
  teamFeatureEnabled,
  teamPermissions,
  teamRoleLabel,
  TEAM_ROLES,
} from "../../app/lib/team/team";

const team = entitlementsForTier("team", "team-monthly");
const pro = entitlementsForTier("pro", "pro-monthly");

describe("the role matrix", () => {
  it("keeps money and settings for the owner only", () => {
    expect(teamPermissions("owner")).toMatchObject({
      estimates: "all",
      priceList: "all",
      clients: "all",
      objects: "all",
      money: true,
      settings: true,
      team: true,
    });

    for (const role of ["estimator", "foreman"] as const) {
      expect(teamPermissions(role)).toMatchObject({
        estimates: "assigned",
        objects: "assigned",
        money: false,
        settings: false,
        team: false,
      });
    }
  });

  it("gives the estimator the price list and the foreman none", () => {
    expect(teamPermissions("estimator").priceList).toBe("all");
    expect(teamPermissions("foreman").priceList).toBe("none");
  });

  it("labels every role and refuses unknown names", () => {
    for (const role of TEAM_ROLES) {
      expect(teamRoleLabel(role).length).toBeGreaterThan(0);
      expect(isTeamRole(role)).toBe(true);
    }

    expect(isTeamRole("admin")).toBe(false);
    expect(isInvitableRole("owner")).toBe(false);
    expect(isInvitableRole("estimator")).toBe(true);
  });

  it("never grants money or settings to a non-owner, for every role", () => {
    expect(() =>
      fc.assert(
        fc.property(fc.constantFrom(...TEAM_ROLES), (role) => {
          const permissions = teamPermissions(role);

          if (role === "owner") {
            return permissions.money && permissions.settings;
          }

          return (
            permissions.money === false &&
            permissions.settings === false &&
            permissions.team === false &&
            permissions.estimates === "assigned" &&
            permissions.objects === "assigned"
          );
        }),
      ),
    ).not.toThrow();
  });
});

describe("the team plan gate", () => {
  it("opens only from Бригада and above", () => {
    expect(teamFeatureEnabled(freeEntitlements())).toBe(false);
    expect(teamFeatureEnabled(pro)).toBe(false);
    expect(teamFeatureEnabled(team)).toBe(true);
    expect(
      teamFeatureEnabled(entitlementsForTier("business", "business-monthly")),
    ).toBe(true);
  });

  it("counts the owner as a seat", () => {
    const usage = seatUsage(team, 1, 1);

    expect(usage).toMatchObject({ used: 3, limit: 5, remaining: 2 });
    expect(canInviteSeat(usage)).toBe(true);
  });

  it("refuses a seat on the family tier even with no members", () => {
    const usage = seatUsage(pro, 0, 0);

    expect(usage).toMatchObject({ used: 1, limit: 1, remaining: 0 });
    expect(canInviteSeat(usage)).toBe(false);
  });

  it("stops inviting once members and pending invites fill the map", () => {
    const full = seatUsage(team, 3, 1);

    expect(full.used).toBe(5);
    expect(canInviteSeat(full)).toBe(false);
    expect(canAcceptSeat(team, 4)).toBe(false);
    expect(canAcceptSeat(team, 3)).toBe(true);
  });

  it("uses the capability map's users limit, not a tier name", () => {
    const capped: Entitlements = {
      ...team,
      limits: { ...team.limits, users: 2 },
    };

    expect(seatUsage(capped, 1, 0).remaining).toBe(0);
    expect(canInviteSeat(seatUsage(capped, 1, 0))).toBe(false);
  });
});

describe("invitation state", () => {
  const now = new Date("2026-12-03T12:00:00.000Z");
  const base = {
    acceptedAt: null,
    revokedAt: null,
    expiresAt: new Date("2026-12-10T12:00:00.000Z"),
  };

  it("is pending until the clock passes the expiry", () => {
    expect(invitationState(base, now)).toBe("pending");
    expect(invitationState(base, new Date("2026-12-10T12:00:00.000Z"))).toBe(
      "expired",
    );
    expect(invitationStateLabel("expired")).toBe("Истекло");
  });

  it("lets revocation win over an earlier acceptance", () => {
    expect(
      invitationState({ ...base, acceptedAt: now, revokedAt: now }, now),
    ).toBe("revoked");
    expect(invitationState({ ...base, acceptedAt: now }, now)).toBe("accepted");
  });
});

describe("owner protection", () => {
  it("never lets the owner remove or demote themselves", () => {
    expect(
      canRemoveMember({
        ownerId: "owner",
        actorRole: "owner",
        targetUserId: "owner",
      }),
    ).toBe(false);
    expect(
      canChangeMemberRole({
        ownerId: "owner",
        actorRole: "owner",
        targetUserId: "owner",
        role: "foreman",
      }),
    ).toBe(false);
  });

  it("lets the owner remove a member but never the reverse", () => {
    expect(
      canRemoveMember({
        ownerId: "owner",
        actorRole: "owner",
        targetUserId: "member",
      }),
    ).toBe(true);
    expect(
      canRemoveMember({
        ownerId: "owner",
        actorRole: "estimator",
        targetUserId: "member",
      }),
    ).toBe(false);
  });

  it("refuses the owner role in a member change", () => {
    expect(
      canChangeMemberRole({
        ownerId: "owner",
        actorRole: "owner",
        targetUserId: "member",
        role: "owner",
      }),
    ).toBe(false);
  });
});
