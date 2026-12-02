import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";

import { notificationPreference } from "../db/notifications-schema";
import { db } from "../db/db.server";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPreferences,
} from "./types";

export type NotificationPreferenceRow = {
  userId: string;
  preferences: NotificationPreferences;
  digestLastSentAt: Date | null;
};

function preferencesFromRow(
  row: typeof notificationPreference.$inferSelect,
): NotificationPreferences {
  return {
    emailEnabled: row.emailEnabled,
    telegramEnabled: row.telegramEnabled,
    pushEnabled: row.pushEnabled,
    digestEnabled: row.digestEnabled,
  };
}

/** The switches the account page renders; defaults when nothing is saved. */
export async function getNotificationPreferences(
  userId: string,
): Promise<NotificationPreferences> {
  const [row] = await db
    .select()
    .from(notificationPreference)
    .where(eq(notificationPreference.userId, userId))
    .limit(1);

  return row
    ? preferencesFromRow(row)
    : { ...DEFAULT_NOTIFICATION_PREFERENCES };
}

/**
 * Load the preference rows for a batch of users. Used by the tick to decide
 * which email deliveries belong to a digest user in one query.
 */
export async function notificationPreferencesByUser(
  userIds: readonly string[],
): Promise<Map<string, NotificationPreferenceRow>> {
  const map = new Map<string, NotificationPreferenceRow>();

  for (const userId of userIds) {
    map.set(userId, {
      userId,
      preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES },
      digestLastSentAt: null,
    });
  }

  if (userIds.length === 0) return map;

  const rows = await db
    .select()
    .from(notificationPreference)
    .where(inArray(notificationPreference.userId, [...userIds]));

  for (const row of rows) {
    map.set(row.userId, {
      userId: row.userId,
      preferences: preferencesFromRow(row),
      digestLastSentAt: row.digestLastSentAt,
    });
  }

  return map;
}

/**
 * Save the account switches. Digest without email has no meaning, so the
 * caller's digest flag is stored only while email is on.
 */
export async function saveNotificationPreferences(
  userId: string,
  input: NotificationPreferences,
): Promise<NotificationPreferences> {
  const next: NotificationPreferences = {
    emailEnabled: input.emailEnabled,
    telegramEnabled: input.telegramEnabled,
    pushEnabled: input.pushEnabled,
    digestEnabled: input.digestEnabled && input.emailEnabled,
  };

  await db
    .insert(notificationPreference)
    .values({
      id: randomUUID(),
      userId,
      ...next,
    })
    .onConflictDoUpdate({
      target: notificationPreference.userId,
      set: next,
    });

  return next;
}

/** Record the digest window a user just received. Creates the row if needed. */
export async function markNotificationDigestSent(
  userId: string,
  sentAt: Date,
): Promise<void> {
  await db
    .insert(notificationPreference)
    .values({
      id: randomUUID(),
      userId,
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      digestEnabled: true,
      digestLastSentAt: sentAt,
    })
    .onConflictDoUpdate({
      target: notificationPreference.userId,
      set: { digestLastSentAt: sentAt },
    });
}

/** Every user who opted into a digest and still receives email. */
export async function digestUsers(): Promise<NotificationPreferenceRow[]> {
  const rows = await db
    .select()
    .from(notificationPreference)
    .where(eq(notificationPreference.digestEnabled, true));

  return rows
    .filter((row) => row.emailEnabled)
    .map((row) => ({
      userId: row.userId,
      preferences: preferencesFromRow(row),
      digestLastSentAt: row.digestLastSentAt,
    }));
}
