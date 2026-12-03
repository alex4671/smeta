process.env.DATABASE_URL = ":memory:";
process.env.BETTER_AUTH_SECRET = "team-test-secret";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ClientsSchema = typeof import("../../app/lib/db/clients-schema");
type TeamSchema = typeof import("../../app/lib/db/team-schema");
type TeamServer = typeof import("../../app/lib/team/team.server");
type TeamContext = typeof import("../../app/lib/team/workspace-context.server");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Clients = typeof import("../../app/lib/clients/clients.server");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let estimatesSchema: EstimatesSchema;
let clientsSchema: ClientsSchema;
let teamSchema: TeamSchema;
let team: TeamServer;
let context: TeamContext;
let estimates: Estimates;
let clients: Clients;

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-03T12:00:00.000Z");

async function seedUser(id: string, email = id + "@example.com") {
  await db.insert(authSchema.user).values({
    id,
    name: id,
    email,
    emailVerified: false,
  });
}

async function seedSubscription(userId: string, planId = "team-monthly") {
  const now = Date.now();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId,
    status: "active",
    amountMinor: 299_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now - 10 * DAY_MS),
    currentPeriodEnd: new Date(now + 20 * DAY_MS),
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
  });
}

async function seedObject(userId: string, name: string): Promise<string> {
  const id = randomUUID();

  await db.insert(clientsSchema.siteObject).values({
    id,
    userId,
    name,
    address: "ул. Ленина, 1",
    note: "",
  });

  return id;
}

async function seedEstimate(options: {
  userId: string;
  title: string;
  objectId?: string | null;
  clientId?: string | null;
  createdByUserId?: string | null;
}): Promise<string> {
  const id = randomUUID();

  await db.insert(estimatesSchema.estimate).values({
    id,
    userId: options.userId,
    title: options.title,
    objectId: options.objectId ?? null,
    clientId: options.clientId ?? null,
    createdByUserId: options.createdByUserId ?? null,
  });

  return id;
}

async function acceptOwnerInvitation(
  ownerId: string,
  userId: string,
  email: string,
  role: "estimator" | "foreman" = "estimator",
) {
  const invited = await team.inviteTeamMember({
    ownerId,
    actorId: ownerId,
    email,
    role,
    now: NOW,
  });

  if (!invited.ok) throw new Error("invite failed: " + invited.reason);

  const accepted = await team.acceptTeamInvitation({
    token: team.signInviteToken(invited.invitation.id),
    userId,
    userEmail: email,
    now: NOW,
  });

  if (!accepted.ok) throw new Error("accept failed: " + accepted.reason);

  return { invitation: invited.invitation, accepted };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  clientsSchema = await import("../../app/lib/db/clients-schema");
  teamSchema = await import("../../app/lib/db/team-schema");
  team = await import("../../app/lib/team/team.server");
  context = await import("../../app/lib/team/workspace-context.server");
  estimates = await import("../../app/lib/estimates/estimates.server");
  clients = await import("../../app/lib/clients/clients.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(teamSchema.teamActivity);
  await db.delete(teamSchema.objectAssignment);
  await db.delete(teamSchema.teamInvitation);
  await db.delete(teamSchema.teamMember);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(clientsSchema.siteObject);
  await db.delete(clientsSchema.client);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);

  await seedUser("owner");
  await seedUser("estimator");
  await seedUser("foreman");
  await seedUser("stranger");
  await seedSubscription("owner");
});

describe("invitations", () => {
  it("creates a pending link, accepts it once and journals both steps", async () => {
    const invited = await team.inviteTeamMember({
      ownerId: "owner",
      actorId: "owner",
      email: "Estimator@Example.com",
      role: "estimator",
      now: NOW,
    });

    expect(invited.ok).toBe(true);
    if (!invited.ok) return;

    expect(invited.invitation).toMatchObject({
      email: "estimator@example.com",
      role: "estimator",
      state: "pending",
    });

    const token = team.signInviteToken(invited.invitation.id);
    const found = await team.findInvitationByToken(token, NOW);

    expect(found).toMatchObject({
      ownerName: "owner",
      role: "estimator",
      state: "pending",
    });

    const wrong = await team.acceptTeamInvitation({
      token,
      userId: "stranger",
      userEmail: "stranger@example.com",
      now: NOW,
    });

    expect(wrong).toEqual({ ok: false, reason: "email_mismatch" });

    const accepted = await team.acceptTeamInvitation({
      token,
      userId: "estimator",
      userEmail: "estimator@example.com",
      now: NOW,
    });

    expect(accepted).toMatchObject({
      ok: true,
      ownerId: "owner",
      role: "estimator",
      alreadyMember: false,
    });

    const workspace = await team.getWorkspace("estimator");

    expect(workspace).toMatchObject({
      ownerId: "owner",
      actorId: "estimator",
      role: "estimator",
      permissions: { money: false, settings: false },
    });

    const activity = await db.select().from(teamSchema.teamActivity);
    // oxlint-disable-next-line unicorn/no-array-sort
    const actions = activity.map((row) => row.action).sort();

    expect(actions).toEqual(["invitation.accepted", "invitation.created"]);
    expect(JSON.stringify(activity)).not.toContain("estimator@example.com");

    const again = await team.acceptTeamInvitation({
      token,
      userId: "estimator",
      userEmail: "estimator@example.com",
      now: NOW,
    });

    expect(again).toMatchObject({ ok: true, alreadyMember: true });
  });

  it("revokes a link and refuses it afterwards", async () => {
    const invited = await team.inviteTeamMember({
      ownerId: "owner",
      actorId: "owner",
      email: "estimator@example.com",
      role: "estimator",
      now: NOW,
    });

    if (!invited.ok) throw new Error("invite failed");

    expect(
      await team.revokeTeamInvitation({
        ownerId: "owner",
        actorId: "owner",
        invitationId: invited.invitation.id,
        now: NOW,
      }),
    ).toBe(true);

    const token = team.signInviteToken(invited.invitation.id);

    expect(await team.findInvitationByToken(token, NOW)).toMatchObject({
      state: "revoked",
    });
    expect(
      await team.acceptTeamInvitation({
        token,
        userId: "estimator",
        userEmail: "estimator@example.com",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "not_pending" });
  });

  it("refuses the self address and a duplicate pending invite", async () => {
    expect(
      await team.inviteTeamMember({
        ownerId: "owner",
        actorId: "owner",
        email: "owner@example.com",
        role: "estimator",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "self" });

    expect(
      (
        await team.inviteTeamMember({
          ownerId: "owner",
          actorId: "owner",
          email: "estimator@example.com",
          role: "estimator",
          now: NOW,
        })
      ).ok,
    ).toBe(true);

    expect(
      await team.inviteTeamMember({
        ownerId: "owner",
        actorId: "owner",
        email: "estimator@example.com",
        role: "foreman",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "already_invited" });
  });
});

describe("the plan gate and the seat limit", () => {
  it("refuses the feature on Про", async () => {
    await db
      .delete(billingSchema.subscription)
      .where(eq(billingSchema.subscription.userId, "owner"));
    await seedSubscription("owner", "pro-monthly");

    expect(
      await team.inviteTeamMember({
        ownerId: "owner",
        actorId: "owner",
        email: "estimator@example.com",
        role: "estimator",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "not_entitled" });
  });

  it("reserves a seat for every pending invitation", async () => {
    for (const [index, userId] of [
      "estimator",
      "foreman",
      "stranger",
    ].entries()) {
      await acceptOwnerInvitation(
        "owner",
        userId,
        userId + "@example.com",
        index === 1 ? "foreman" : "estimator",
      );
    }

    // Owner + three members = four seats. One pending invitation fills five.
    const last = await team.inviteTeamMember({
      ownerId: "owner",
      actorId: "owner",
      email: "late@example.com",
      role: "estimator",
      now: NOW,
    });

    expect(last.ok).toBe(true);

    await seedUser("late", "late@example.com");

    expect(
      await team.inviteTeamMember({
        ownerId: "owner",
        actorId: "owner",
        email: "another@example.com",
        role: "estimator",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "seat_limit" });

    if (!last.ok) return;

    const token = team.signInviteToken(last.invitation.id);

    expect(
      await team.acceptTeamInvitation({
        token,
        userId: "late",
        userEmail: "late@example.com",
        now: NOW,
      }),
    ).toMatchObject({ ok: true, role: "estimator" });

    expect(
      await team.inviteTeamMember({
        ownerId: "owner",
        actorId: "owner",
        email: "another@example.com",
        role: "estimator",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "seat_limit" });
  });

  it("refuses a seat once the team is full", async () => {
    for (const [index, userId] of [
      "estimator",
      "foreman",
      "stranger",
    ].entries()) {
      await acceptOwnerInvitation(
        "owner",
        userId,
        userId + "@example.com",
        index === 1 ? "foreman" : "estimator",
      );
    }

    await seedUser("fourth", "fourth@example.com");
    await acceptOwnerInvitation("owner", "fourth", "fourth@example.com");

    expect(
      await team.inviteTeamMember({
        ownerId: "owner",
        actorId: "owner",
        email: "fifth@example.com",
        role: "estimator",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "seat_limit" });
  });
});

describe("membership changes and the owner", () => {
  it("never removes or demotes the owner", async () => {
    expect(
      await team.removeTeamMember({
        ownerId: "owner",
        actorId: "owner",
        actorRole: "owner",
        userId: "owner",
      }),
    ).toBe(false);

    expect(
      await team.changeTeamMemberRole({
        ownerId: "owner",
        actorId: "owner",
        actorRole: "owner",
        userId: "owner",
        role: "estimator",
      }),
    ).toBe(false);
  });

  it("removes a member with their object grants and journals it", async () => {
    await acceptOwnerInvitation("owner", "estimator", "estimator@example.com");
    const objectId = await seedObject("owner", "Квартира");

    expect(
      await team.setMemberObjects({
        ownerId: "owner",
        actorId: "owner",
        userId: "estimator",
        objectIds: [objectId],
      }),
    ).toBe(true);

    expect(
      await team.removeTeamMember({
        ownerId: "owner",
        actorId: "owner",
        actorRole: "owner",
        userId: "estimator",
      }),
    ).toBe(true);

    expect(await db.select().from(teamSchema.teamMember)).toEqual([]);
    expect(await db.select().from(teamSchema.objectAssignment)).toEqual([]);

    const actions = (await db.select().from(teamSchema.teamActivity)).map(
      (row) => row.action,
    );

    expect(actions).toContain("member.removed");
    expect(actions).toContain("member.objects_changed");
  });

  it("changes a role and refuses an unknown one", async () => {
    await acceptOwnerInvitation("owner", "foreman", "foreman@example.com");

    expect(
      await team.changeTeamMemberRole({
        ownerId: "owner",
        actorId: "owner",
        actorRole: "owner",
        userId: "foreman",
        role: "estimator",
      }),
    ).toBe(true);

    expect((await team.getWorkspace("foreman")).role).toBe("estimator");
    expect(
      await team.changeTeamMemberRole({
        ownerId: "owner",
        actorId: "owner",
        actorRole: "owner",
        userId: "foreman",
        role: "owner",
      }),
    ).toBe(false);
  });
});

describe("estimate visibility", () => {
  it("shows the member only assigned objects and their own drafts", async () => {
    await acceptOwnerInvitation("owner", "estimator", "estimator@example.com");
    const assigned = await seedObject("owner", "Назначенный");
    await seedObject("owner", "Чужой");

    await team.setMemberObjects({
      ownerId: "owner",
      actorId: "owner",
      userId: "estimator",
      objectIds: [assigned],
    });

    const visible = await seedEstimate({
      userId: "owner",
      title: "Видимая",
      objectId: assigned,
    });
    const hidden = await seedEstimate({
      userId: "owner",
      title: "Скрытая",
      objectId: (await db.select().from(clientsSchema.siteObject))[1]!.id,
    });
    const draft = await seedEstimate({
      userId: "owner",
      title: "Свой черновик",
      createdByUserId: "estimator",
    });
    const foreign = await seedEstimate({
      userId: "stranger",
      title: "Чужая смета",
    });

    const workspace = await team.getWorkspace("estimator");
    let memberDraft = "";

    await context.runWithWorkspace(workspace, async () => {
      memberDraft = await estimates.createEstimate(
        "owner",
        "Черновик сметчика",
      );
    });

    await context.runWithWorkspace(workspace, async () => {
      expect(
        await estimates.getEstimateForUser("owner", visible),
      ).not.toBeNull();
      expect(await estimates.getEstimateForUser("owner", hidden)).toBeNull();
      expect(await estimates.getEstimateForUser("owner", draft)).not.toBeNull();
      expect(await estimates.getEstimateForUser("owner", foreign)).toBeNull();

      const page = await estimates.listEstimatePage("owner", {
        ...(await import("../../app/lib/estimates/list-query"))
          .DEFAULT_ESTIMATE_LIST_QUERY,
        scope: "all",
      });

      // oxlint-disable-next-line unicorn/no-array-sort
      expect(page.items.map((row) => row.id).sort()).toEqual(
        // oxlint-disable-next-line unicorn/no-array-sort
        [visible, draft, memberDraft].sort(),
      );
    });

    const actions = (await db.select().from(teamSchema.teamActivity)).map(
      (row) => row.action,
    );

    expect(actions).toContain("estimate.created");
  });

  it("hides an unassigned object and client from the member", async () => {
    await acceptOwnerInvitation("owner", "estimator", "estimator@example.com");
    const assigned = await seedObject("owner", "Назначенный");
    const foreign = await seedObject("owner", "Чужой");

    await team.setMemberObjects({
      ownerId: "owner",
      actorId: "owner",
      userId: "estimator",
      objectIds: [assigned],
    });

    const workspace = await team.getWorkspace("estimator");

    await context.runWithWorkspace(workspace, async () => {
      expect(await clients.getObjectCard("owner", assigned)).not.toBeNull();
      expect(await clients.getObjectCard("owner", foreign)).toBeNull();

      const list = await clients.listObjects("owner");

      expect(list.map((row) => row.id)).toEqual([assigned]);
    });
  });

  it("lets the owner see every object", async () => {
    const first = await seedObject("owner", "Первый");
    const second = await seedObject("owner", "Второй");
    const workspace = await team.getWorkspace("owner");

    await context.runWithWorkspace(workspace, async () => {
      const list = await clients.listObjects("owner");

      // oxlint-disable-next-line unicorn/no-array-sort
      expect(list.map((row) => row.id).sort()).toEqual(
        // oxlint-disable-next-line unicorn/no-array-sort
        [first, second].sort(),
      );
    });
  });
});
