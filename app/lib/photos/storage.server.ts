import { randomUUID } from "node:crypto";

import { Files, FilesError } from "files-sdk";
import { yandex, type YandexAdapter } from "files-sdk/yandex";

import { photoExtension, type PhotoMimeType } from "./photo-file";

/**
 * The only writable place for photo reports, floor plans and avatars. Every
 * file lives in Yandex Object Storage through files-sdk's yandex adapter;
 * nothing is written to local disk. `public/` is read-only at runtime, and
 * the contractor logo stays a data URL in SQLite.
 *
 * Keys live under `users/<userId>/<section>/<uuid>.<ext>`, where the section
 * names the feature that owns the file (`photos`, `floor-plans`, `avatar`,
 * ...). The uploaded filename never reaches the bucket key, so traversal is
 * impossible by construction. Legacy flat keys remain readable and deletable
 * so rows written before the folder layout keep working.
 */

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

type YandexStorageConfig = {
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

let yandexClient: { signature: string; files: Files<YandexAdapter> } | null =
  null;

function envValue(name: string): string {
  return process.env[name]?.trim() ?? "";
}

/**
 * Read the Yandex Object Storage configuration. Null means nothing is
 * configured; a half-configured set fails loudly instead of hiding the typo.
 */
export function readYandexStorageConfig(): YandexStorageConfig | null {
  const bucket = envValue("YANDEX_BUCKET");
  const accessKeyId = envValue("YANDEX_ACCESS_KEY_ID");
  const secretAccessKey = envValue("YANDEX_SECRET_ACCESS_KEY");
  const values = [bucket, accessKeyId, secretAccessKey];

  if (values.every((value) => value.length === 0)) return null;

  if (values.some((value) => value.length === 0)) {
    throw new Error(
      "YANDEX_BUCKET, YANDEX_ACCESS_KEY_ID and YANDEX_SECRET_ACCESS_KEY must be set together",
    );
  }

  return { bucket, accessKeyId, secretAccessKey };
}

function requireYandexStorageConfig(): YandexStorageConfig {
  const config = readYandexStorageConfig();

  if (!config) {
    throw new Error(
      "Yandex Object Storage is not configured: set YANDEX_BUCKET, YANDEX_ACCESS_KEY_ID and YANDEX_SECRET_ACCESS_KEY",
    );
  }

  return config;
}

function yandexFiles(config: YandexStorageConfig): Files<YandexAdapter> {
  const signature = [
    config.bucket,
    config.accessKeyId,
    config.secretAccessKey,
  ].join("\0");

  if (!yandexClient || yandexClient.signature !== signature) {
    yandexClient = {
      signature,
      files: new Files({
        adapter: yandex({
          bucket: config.bucket,
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        }),
      }),
    };
  }

  return yandexClient.files;
}

function isNotFound(error: unknown): boolean {
  return error instanceof FilesError && error.code === "NotFound";
}

function uploadContentType(key: string): string {
  const dot = key.lastIndexOf(".");
  const extension = dot >= 0 ? key.slice(dot + 1).toLowerCase() : "";

  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

/** Feature folders inside a user's bucket prefix. */
export type UploadSection = "photos" | "floor-plans" | "avatar";

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function isSafeSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment.length <= 80 &&
    segment !== "." &&
    segment !== ".." &&
    SAFE_SEGMENT.test(segment)
  );
}

/**
 * A generated key such as `users/<userId>/photos/<uuid>.jpg`. Only the
 * owning user's id and a fixed section name reach the path; the uploaded
 * filename never does.
 */
export function createUploadStorageKey(
  userId: string,
  section: UploadSection,
  extension: string,
): string {
  if (!isSafeSegment(userId)) {
    throw new Error("Unsafe upload owner id");
  }

  if (!isSafeSegment(extension)) {
    throw new Error("Unsafe upload extension");
  }

  return ["users", userId, section, `${randomUUID()}.${extension}`].join("/");
}

export function createPhotoStorageKey(
  userId: string,
  mimeType: PhotoMimeType,
): string {
  return createUploadStorageKey(userId, "photos", photoExtension(mimeType));
}

/**
 * New keys are `users/<userId>/<section>/<file>`; legacy flat keys (a single
 * generated filename) are still accepted because rows written before the
 * folder layout point at them. Any other shape, traversal segment or Windows
 * separator is rejected.
 */
export function isSafeStorageKey(key: string): boolean {
  if (key.length === 0 || key.length > 160) return false;
  if (key.includes("\0") || key.includes("\\") || key.startsWith("/")) {
    return false;
  }

  const segments = key.split("/");

  if (segments.some((segment) => !isSafeSegment(segment))) return false;

  if (segments.length === 1) return true;

  return segments.length === 4 && segments[0] === "users";
}

function assertSafeStorageKey(key: string): void {
  if (!isSafeStorageKey(key)) {
    throw new Error("Unsafe upload storage key");
  }
}

export async function saveUploadBytes(
  key: string,
  bytes: Uint8Array,
): Promise<void> {
  assertSafeStorageKey(key);

  const config = requireYandexStorageConfig();

  await yandexFiles(config).upload(key, bytes, {
    contentType: uploadContentType(key),
  });
}

/** Null when the row points at a file that is already gone. */
export async function readUploadBytes(key: string): Promise<Buffer | null> {
  assertSafeStorageKey(key);

  const config = requireYandexStorageConfig();

  try {
    const file = await yandexFiles(config).download(key);

    return Buffer.from(await file.arrayBuffer());
  } catch (error) {
    if (!isNotFound(error)) throw error;

    return null;
  }
}

/** Deleting a missing file is not an error: the row is the source of truth. */
export async function deleteUploadBytes(key: string): Promise<void> {
  assertSafeStorageKey(key);

  const config = requireYandexStorageConfig();

  try {
    await yandexFiles(config).delete(key);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

/** Photo shims keep the existing callers and tests on the same primitives. */
export const savePhotoBytes = saveUploadBytes;
export const readPhotoBytes = readUploadBytes;
export const deletePhotoBytes = deleteUploadBytes;
