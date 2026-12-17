import { randomUUID } from "node:crypto";

import { and, asc, eq, sql, sum } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateAttachment,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import {
  fitsPhotoQuota,
  photoOwnerQuotaBytes,
  validatePhotoFile,
} from "./photo-file";
import type { PhotoKind } from "./photo-kind";
import {
  createPhotoStorageKey,
  deletePhotoBytes,
  savePhotoBytes,
} from "./storage.server";

/**
 * Photo reports attached to an estimate. Ownership is checked here rather than
 * in the route: a foreign estimate, section or line is the same answer as a
 * missing one, so no caller can leak the existence of somebody else's row.
 */

export type EstimateAttachmentRow = typeof estimateAttachment.$inferSelect;

export type PhotoUploadInput = {
  declaredMime: string;
  bytes: Uint8Array;
  kind: PhotoKind;
  clientVisible: boolean;
  sectionId?: string | null;
  itemId?: string | null;
};

export type PhotoUploadResult =
  | { ok: true; photo: EstimateAttachmentRow }
  | { ok: false; status: 400 | 404 | 413; error: string };

async function ownsEstimateRow(
  userId: string,
  estimateId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: estimate.id })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  return Boolean(row);
}

/**
 * Resolve the optional target. A line implies its section; a section or line
 * from another estimate is rejected, never silently attached to this one.
 */
async function resolveTarget(
  estimateId: string,
  sectionId: string | null,
  itemId: string | null,
): Promise<
  { ok: true; sectionId: string | null; itemId: string | null } | { ok: false }
> {
  if (itemId) {
    const [row] = await db
      .select({ sectionId: estimateItem.sectionId })
      .from(estimateItem)
      .innerJoin(
        estimateSection,
        eq(estimateItem.sectionId, estimateSection.id),
      )
      .where(
        and(
          eq(estimateItem.id, itemId),
          eq(estimateSection.estimateId, estimateId),
        ),
      )
      .limit(1);

    return row ? { ok: true, sectionId: row.sectionId, itemId } : { ok: false };
  }

  if (sectionId) {
    const [row] = await db
      .select({ id: estimateSection.id })
      .from(estimateSection)
      .where(
        and(
          eq(estimateSection.id, sectionId),
          eq(estimateSection.estimateId, estimateId),
        ),
      )
      .limit(1);

    return row ? { ok: true, sectionId, itemId: null } : { ok: false };
  }

  return { ok: true, sectionId: null, itemId: null };
}

/** Total bytes already stored for one owner, across every estimate. */
export async function usedPhotoBytes(userId: string): Promise<number> {
  const [row] = await db
    .select({ value: sum(estimateAttachment.sizeBytes) })
    .from(estimateAttachment)
    .where(eq(estimateAttachment.userId, userId));

  return typeof row?.value === "number" ? row.value : Number(row?.value ?? 0);
}

/**
 * Store a validated photo and its metadata. The file is written first and the
 * row second; a failed insert removes the file so a quota or DB error never
 * leaves an unattached blob behind.
 */
export async function uploadPhoto(
  userId: string,
  estimateId: string,
  input: PhotoUploadInput,
): Promise<PhotoUploadResult> {
  if (!(await ownsEstimateRow(userId, estimateId))) {
    return { ok: false, status: 404, error: "Смета не найдена." };
  }

  const target = await resolveTarget(
    estimateId,
    input.sectionId ?? null,
    input.itemId ?? null,
  );

  if (!target.ok) {
    return {
      ok: false,
      status: 400,
      error: "Раздел или позиция не относятся к этой смете.",
    };
  }

  const validation = validatePhotoFile(input.declaredMime, input.bytes);

  if (!validation.ok) {
    return { ok: false, status: 400, error: validation.error };
  }

  const quota = photoOwnerQuotaBytes();
  const storageKey = createPhotoStorageKey(userId, validation.mimeType);

  await savePhotoBytes(storageKey, input.bytes);

  try {
    // The quota read and the insert share one synchronous transaction, so two
    // uploads cannot both observe the same "used" number and both pass.
    const photo = db.transaction((tx) => {
      const [used] = tx
        .select({ value: sum(estimateAttachment.sizeBytes) })
        .from(estimateAttachment)
        .where(eq(estimateAttachment.userId, userId))
        .all();
      const usedBytes =
        typeof used?.value === "number" ? used.value : Number(used?.value ?? 0);

      if (!fitsPhotoQuota(usedBytes, input.bytes.byteLength, quota)) {
        return null;
      }

      return (
        tx
          .insert(estimateAttachment)
          .values({
            id: randomUUID(),
            userId,
            estimateId,
            sectionId: target.sectionId,
            itemId: target.itemId,
            kind: input.kind,
            storageKey,
            mimeType: validation.mimeType,
            sizeBytes: input.bytes.byteLength,
            clientVisible: input.clientVisible,
          })
          .returning()
          .all()[0] ?? null
      );
    });

    if (!photo) {
      await deletePhotoBytes(storageKey);

      return {
        ok: false,
        status: 413,
        error: "Закончилось место для фото. Удалите лишние фотографии.",
      };
    }

    return { ok: true, photo };
  } catch (error) {
    await deletePhotoBytes(storageKey);
    throw error;
  }
}

/** Every photo of an owned estimate, oldest first. Null means foreign/missing. */
export async function listPhotosForEstimate(
  userId: string,
  estimateId: string,
): Promise<EstimateAttachmentRow[] | null> {
  if (!(await ownsEstimateRow(userId, estimateId))) return null;

  return db
    .select()
    .from(estimateAttachment)
    .where(eq(estimateAttachment.estimateId, estimateId))
    .orderBy(
      asc(estimateAttachment.createdAt),
      asc(estimateAttachment.id),
      asc(sql`rowid`),
    );
}

/** What the public share page may show; hidden photos never reach this list. */
export async function listClientVisiblePhotos(
  estimateId: string,
): Promise<EstimateAttachmentRow[]> {
  return db
    .select()
    .from(estimateAttachment)
    .where(
      and(
        eq(estimateAttachment.estimateId, estimateId),
        eq(estimateAttachment.clientVisible, true),
      ),
    )
    .orderBy(
      asc(estimateAttachment.createdAt),
      asc(estimateAttachment.id),
      asc(sql`rowid`),
    );
}

export async function getPhotoForOwner(
  userId: string,
  photoId: string,
): Promise<EstimateAttachmentRow | null> {
  const [row] = await db
    .select()
    .from(estimateAttachment)
    .where(
      and(
        eq(estimateAttachment.id, photoId),
        eq(estimateAttachment.userId, userId),
      ),
    )
    .limit(1);

  return row ?? null;
}

/** A visible photo of the shared estimate; hidden and foreign are both null. */
export async function getClientVisiblePhoto(
  estimateId: string,
  photoId: string,
): Promise<EstimateAttachmentRow | null> {
  const [row] = await db
    .select()
    .from(estimateAttachment)
    .where(
      and(
        eq(estimateAttachment.id, photoId),
        eq(estimateAttachment.estimateId, estimateId),
        eq(estimateAttachment.clientVisible, true),
      ),
    )
    .limit(1);

  return row ?? null;
}

/** Delete the row first, then the file. False means foreign or unknown. */
export async function deletePhoto(
  userId: string,
  photoId: string,
): Promise<boolean> {
  const photo = await getPhotoForOwner(userId, photoId);

  if (!photo) return false;

  const result = await db
    .delete(estimateAttachment)
    .where(
      and(
        eq(estimateAttachment.id, photoId),
        eq(estimateAttachment.userId, userId),
      ),
    )
    .run();

  if (result.changes === 0) return false;

  await deletePhotoBytes(photo.storageKey);

  return true;
}

export async function setPhotoVisibility(
  userId: string,
  photoId: string,
  clientVisible: boolean,
): Promise<boolean> {
  const result = await db
    .update(estimateAttachment)
    .set({ clientVisible })
    .where(
      and(
        eq(estimateAttachment.id, photoId),
        eq(estimateAttachment.userId, userId),
      ),
    )
    .run();

  return result.changes > 0;
}

/**
 * Unlink files whose rows are already gone. The caller reads the keys before
 * deleting the estimate, because the attachment rows cascade with it.
 */
export async function deletePhotoFiles(
  storageKeys: readonly string[],
): Promise<void> {
  await Promise.all(storageKeys.map((key) => deletePhotoBytes(key)));
}

/** The keys an estimate cleanup must unlink after the row is deleted. */
export async function photoStorageKeysForEstimate(
  estimateId: string,
): Promise<string[]> {
  const rows = await db
    .select({ storageKey: estimateAttachment.storageKey })
    .from(estimateAttachment)
    .where(eq(estimateAttachment.estimateId, estimateId));

  return rows.map((row) => row.storageKey);
}
