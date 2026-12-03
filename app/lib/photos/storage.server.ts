import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";

import { photoExtension, type PhotoMimeType } from "./photo-file";

/**
 * The only writable place for photo reports. `public/` is read-only at
 * runtime, and the logo is the one image that stays a data URL in SQLite.
 *
 * A key is a generated UUID plus the extension detected from the bytes. The
 * uploaded filename never reaches the filesystem, so traversal is impossible
 * by construction; `photoAbsolutePath` still re-checks the resolved path.
 */

export const DEFAULT_UPLOAD_DIR = "./data/uploads";

function isInside(parent: string, child: string): boolean {
  const step = relative(parent, child);

  return step === "" || (!step.startsWith("..") && !isAbsolute(step));
}

/** Resolve the configured upload root and refuse one inside `public/`. */
export function uploadDirectory(): string {
  const configured = process.env.UPLOAD_DIR?.trim();
  const root = resolve(
    configured && configured.length > 0 ? configured : DEFAULT_UPLOAD_DIR,
  );
  const publicDir = resolve("public");

  if (isInside(publicDir, root)) {
    throw new Error("UPLOAD_DIR must not be inside public/");
  }

  return root;
}

/** A generated flat key such as `1f2e...-.jpg`; no user text is involved. */
export function createUploadStorageKey(extension: string): string {
  return randomUUID() + "." + extension;
}

export function createPhotoStorageKey(mimeType: PhotoMimeType): string {
  return createUploadStorageKey(photoExtension(mimeType));
}

export function isSafeStorageKey(key: string): boolean {
  if (key.length === 0 || key.length > 160) return false;
  if (key.includes("\0") || key.includes("/") || key.includes("\\")) {
    return false;
  }

  return basename(key) === key && key !== "." && key !== "..";
}

/** The absolute path for a key, or a loud failure for a forged one. */
export function uploadAbsolutePath(key: string): string {
  if (!isSafeStorageKey(key)) {
    throw new Error("Unsafe upload storage key");
  }

  const root = uploadDirectory();
  const target = resolve(root, key);

  if (!isInside(root, target)) {
    throw new Error("Upload storage key escapes the upload directory");
  }

  return target;
}

export async function saveUploadBytes(
  key: string,
  bytes: Uint8Array,
): Promise<void> {
  const target = uploadAbsolutePath(key);

  await mkdir(uploadDirectory(), { recursive: true });
  await writeFile(target, bytes);
}

/** Null when the row points at a file that is already gone. */
export async function readUploadBytes(key: string): Promise<Buffer | null> {
  try {
    return await readFile(uploadAbsolutePath(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;

    throw error;
  }
}

/** Deleting a missing file is not an error: the row is the source of truth. */
export async function deleteUploadBytes(key: string): Promise<void> {
  try {
    await unlink(uploadAbsolutePath(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;

    throw error;
  }
}

/** Photo shims keep the existing callers and tests on the same primitives. */
export function photoAbsolutePath(key: string): string {
  return uploadAbsolutePath(key);
}

export const savePhotoBytes = saveUploadBytes;
export const readPhotoBytes = readUploadBytes;
export const deletePhotoBytes = deleteUploadBytes;
