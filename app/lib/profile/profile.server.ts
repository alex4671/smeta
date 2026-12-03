import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../db/db.server";
import { contractorProfile } from "../db/estimates-schema";
import type { ContractorProfileInput } from "./inputs";

export type ContractorProfileRow = typeof contractorProfile.$inferSelect;

/**
 * The profile belongs to exactly one user, so every read is scoped by the
 * signed-in user id. There is no cross-user lookup and no 403: a missing row
 * is simply a profile that has not been filled in yet.
 */
export async function getProfileForUser(
  userId: string,
): Promise<ContractorProfileRow | null> {
  const [row] = await db
    .select()
    .from(contractorProfile)
    .where(eq(contractorProfile.userId, userId))
    .limit(1);

  return row ?? null;
}

/** Create or update the one profile row. The logo is left untouched. */
export async function saveProfile(
  userId: string,
  input: ContractorProfileInput,
): Promise<void> {
  await db
    .insert(contractorProfile)
    .values({ id: randomUUID(), userId, ...input })
    .onConflictDoUpdate({
      target: contractorProfile.userId,
      set: {
        displayName: input.displayName,
        phone: input.phone,
        email: input.email,
        address: input.address,
        region: input.region ?? null,
      },
    })
    .run();
}

/** Store a validated data URL, creating the row when the logo comes first. */
export async function saveProfileLogo(
  userId: string,
  logoDataUrl: string,
): Promise<void> {
  await db
    .insert(contractorProfile)
    .values({ id: randomUUID(), userId, logoDataUrl })
    .onConflictDoUpdate({
      target: contractorProfile.userId,
      set: { logoDataUrl },
    })
    .run();
}

export async function deleteProfileLogo(userId: string): Promise<void> {
  await db
    .update(contractorProfile)
    .set({ logoDataUrl: null })
    .where(eq(contractorProfile.userId, userId))
    .run();
}
