import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../db/db.server";
import { contractorProfile } from "../db/estimates-schema";
import type { ContractorProfileInput } from "./inputs";

export type ContractorProfileRow = typeof contractorProfile.$inferSelect;

export type ProfileImageKind = "signature" | "stamp";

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

/**
 * Create or update the one profile row. A legacy caller that omits the terms
 * fields writes empty values, exactly as the old form did; the images are left
 * untouched because they have their own intents.
 */
export async function saveProfile(
  userId: string,
  input: ContractorProfileInput,
): Promise<void> {
  const values = {
    displayName: input.displayName,
    phone: input.phone,
    email: input.email,
    address: input.address,
    region: input.region ?? null,
    legalName: input.legalName ?? null,
    inn: input.inn ?? null,
    ogrn: input.ogrn ?? null,
    bankName: input.bankName ?? null,
    bankAccount: input.bankAccount ?? null,
    bankBik: input.bankBik ?? null,
    bankCorrAccount: input.bankCorrAccount ?? null,
    termsIncluded: input.termsIncluded ?? null,
    termsExcluded: input.termsExcluded ?? null,
    termsDates: input.termsDates ?? null,
    termsPayment: input.termsPayment ?? null,
    termsWarranty: input.termsWarranty ?? null,
    termsForceMajeure: input.termsForceMajeure ?? null,
  };

  await db
    .insert(contractorProfile)
    .values({ id: randomUUID(), userId, ...values })
    .onConflictDoUpdate({
      target: contractorProfile.userId,
      set: values,
    })
    .run();
}

/** Store a validated data URL, creating the row when the image comes first. */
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

/** Store or clear the signature (подпись) image. */
export async function saveProfileSignature(
  userId: string,
  dataUrl: string,
): Promise<void> {
  await saveProfileImage(userId, "signature", dataUrl);
}

export async function deleteProfileSignature(userId: string): Promise<void> {
  await saveProfileImage(userId, "signature", null);
}

/** Store or clear the seal (печать) image. */
export async function saveProfileStamp(
  userId: string,
  dataUrl: string,
): Promise<void> {
  await saveProfileImage(userId, "stamp", dataUrl);
}

export async function deleteProfileStamp(userId: string): Promise<void> {
  await saveProfileImage(userId, "stamp", null);
}

async function saveProfileImage(
  userId: string,
  kind: ProfileImageKind,
  dataUrl: string | null,
): Promise<void> {
  const field =
    kind === "signature"
      ? { signatureDataUrl: dataUrl }
      : { stampDataUrl: dataUrl };

  await db
    .insert(contractorProfile)
    .values({ id: randomUUID(), userId, ...field })
    .onConflictDoUpdate({
      target: contractorProfile.userId,
      set: field,
    })
    .run();
}
