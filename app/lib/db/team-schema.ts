import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { siteObject } from "./clients-schema";
import { user } from "./schema";

/**
 * Team tables: one workspace owner, the people the owner invited, the objects
 * each person may see, and an append-only journal of access changes.
 *
 * The owner is not a row in `team_member`: ownership is the account itself, so
 * the owner can never be removed, demoted or left without access. A member's
 * data still belongs to the owner's user id — this table only says who may
 * work in that workspace and under which role. The journal stores ids and
 * action names, never an email, a name or a token.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

export const teamMember = sqliteTable(
  "team_member",
  {
    id: text("id").primaryKey(),
    /** The workspace owner whose data the member works in. */
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The invited account. One account belongs to at most one team. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** estimator | foreman. The owner role is implicit and never stored. */
    role: text("role").notNull(),
    invitedBy: text("invited_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("team_member_owner_user_unique").on(
      table.ownerId,
      table.userId,
    ),
    uniqueIndex("team_member_user_unique").on(table.userId),
    index("team_member_owner_idx").on(table.ownerId, table.createdAt),
  ],
);

/**
 * One invitation addressed to an email. The link token is signed from the row
 * id, so the owner can copy it again from the team page; the row itself is
 * one-time because accepting or revoking it closes the link.
 */
export const teamInvitation = sqliteTable(
  "team_invitation",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Folded to lower case; the invitee must sign in with this address. */
    email: text("email").notNull(),
    role: text("role").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at").notNull(),
    acceptedAt: timestamp("accepted_at"),
    acceptedByUserId: text("accepted_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    revokedAt: timestamp("revoked_at"),
    createdAt: createdAt(),
  },
  (table) => [
    index("team_invitation_owner_created_idx").on(
      table.ownerId,
      table.createdAt,
    ),
    index("team_invitation_email_idx").on(table.email),
  ],
);

/**
 * One object a member may see. A member sees an estimate only when it belongs
 * to an assigned object or the member created it. Removing a member deletes
 * the assignments explicitly; dropping the membership never leaves an orphan
 * grant behind.
 */
export const objectAssignment = sqliteTable(
  "object_assignment",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    memberUserId: text("member_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    objectId: text("object_id")
      .notNull()
      .references(() => siteObject.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("object_assignment_member_object_unique").on(
      table.memberUserId,
      table.objectId,
    ),
    index("object_assignment_owner_idx").on(table.ownerId),
    index("object_assignment_object_idx").on(table.objectId),
  ],
);

/**
 * The team journal: who changed access, what they changed and when. Subject
 * ids point at a member, an invitation or an object; no email, name or token
 * is copied here, so the log cannot become a second address book.
 */
export const teamActivity = sqliteTable(
  "team_activity",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The signed-in account that performed the action. */
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** invitation.created | invitation.revoked | invitation.accepted | ... */
    action: text("action").notNull(),
    /** member | invitation | object | estimate | none */
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id"),
    createdAt: createdAt(),
  },
  (table) => [
    index("team_activity_owner_created_idx").on(table.ownerId, table.createdAt),
  ],
);
