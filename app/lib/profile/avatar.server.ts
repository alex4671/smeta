import {
  createUploadStorageKey,
  deleteUploadBytes,
  isSafeStorageKey,
  readUploadBytes,
  saveUploadBytes,
} from "../photos/storage.server";
import type { LogoMimeType } from "./logo";

/** The feature folder inside a user's bucket prefix. */
export const AVATAR_SECTION = "avatar";

function avatarExtension(mimeType: LogoMimeType): "png" | "jpg" {
  return mimeType === "image/png" ? "png" : "jpg";
}

/** A stored avatar key is scoped to the owner and names the avatar folder. */
export function isUserAvatarKey(
  userId: string,
  image: string | null | undefined,
): image is string {
  return (
    typeof image === "string" &&
    image.startsWith(`users/${userId}/${AVATAR_SECTION}/`) &&
    isSafeStorageKey(image)
  );
}

/**
 * The browser-facing URL for an avatar. Uploaded keys go through the owner's
 * image route; an external OAuth picture is used as-is. The version keeps a
 * replaced image from staying cached under the same URL.
 */
export function publicAvatarUrl(
  image: string | null | undefined,
  version?: Date | string | number | null,
): string | null {
  if (!image) return null;

  if (/^(?:https?:|data:image\/)/iu.test(image)) return image;

  const stamp = version ? new Date(version).getTime() : Number.NaN;

  return Number.isFinite(stamp) ? `/avatar?v=${stamp}` : "/avatar";
}

export async function saveUserAvatar(
  userId: string,
  mimeType: LogoMimeType,
  bytes: Uint8Array,
): Promise<string> {
  const key = createUploadStorageKey(
    userId,
    AVATAR_SECTION,
    avatarExtension(mimeType),
  );

  await saveUploadBytes(key, bytes);

  return key;
}

export async function deleteStoredUserAvatar(
  userId: string,
  image: string | null | undefined,
): Promise<void> {
  if (!isUserAvatarKey(userId, image)) return;

  await deleteUploadBytes(image);
}

export async function readUserAvatar(
  userId: string,
  image: string | null | undefined,
): Promise<{ bytes: Buffer; mimeType: string } | null> {
  if (!isUserAvatarKey(userId, image)) return null;

  const bytes = await readUploadBytes(image);

  if (!bytes) return null;

  return {
    bytes,
    mimeType: image.endsWith(".png") ? "image/png" : "image/jpeg",
  };
}
