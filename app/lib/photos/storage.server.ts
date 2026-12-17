import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";

import { Files, FilesError } from "files-sdk";
import { yandex, type YandexAdapter } from "files-sdk/yandex";

import { photoExtension, type PhotoMimeType } from "./photo-file";

/**
 * The only writable place for photo reports and floor plans. `public/` is
 * read-only at runtime, and the logo is the one image that stays a data URL in
 * SQLite.
 *
 * Local disk stays the default. When `YANDEX_BUCKET` and both static key
 * variables are set, and `UPLOAD_DIR` is not, files go to Yandex Object
 * Storage through files-sdk's yandex adapter instead. Existing local files
 * remain readable as a fallback so switching storage does not hide old uploads.
 *
 * A key is a generated UUID plus the extension detected from the bytes. The
 * uploaded filename never reaches the filesystem or the bucket key, so
 * traversal is impossible by construction; `uploadAbsolutePath` still
 * re-checks the resolved path.
 */

export const DEFAULT_UPLOAD_DIR = "./data/uploads";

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

function isInside(parent: string, child: string): boolean {
  const step = relative(parent, child);

  return step === "" || (!step.startsWith("..") && !isAbsolute(step));
}

/**
 * Resolve the configured upload root and refuse one inside `public/`. This is
 * the local-disk root; S3 mode does not use it for writes.
 */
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

/**
 * Read the Yandex Object Storage configuration. Null means the provider is
 * not configured; a half-configured set fails loudly instead of silently
 * falling back to disk in production.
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

/**
 * The active object-storage configuration, or null when local disk is the
 * chosen backend. An explicit `UPLOAD_DIR` pins local disk (tests and
 * self-hosted single-node deployments rely on that).
 */
function activeYandexStorageConfig(): YandexStorageConfig | null {
  if (envValue("UPLOAD_DIR").length > 0) return null;

  return readYandexStorageConfig();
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

function assertSafeStorageKey(key: string): void {
  if (!isSafeStorageKey(key)) {
    throw new Error("Unsafe upload storage key");
  }
}

/** The absolute path for a key, or a loud failure for a forged one. */
export function uploadAbsolutePath(key: string): string {
  assertSafeStorageKey(key);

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
  assertSafeStorageKey(key);

  const config = activeYandexStorageConfig();

  if (config) {
    await yandexFiles(config).upload(key, bytes, {
      contentType: uploadContentType(key),
    });

    return;
  }

  const target = uploadAbsolutePath(key);

  await mkdir(uploadDirectory(), { recursive: true });
  await writeFile(target, bytes);
}

async function readLocalUploadBytes(key: string): Promise<Buffer | null> {
  try {
    return await readFile(uploadAbsolutePath(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;

    throw error;
  }
}

/** Null when the row points at a file that is already gone. */
export async function readUploadBytes(key: string): Promise<Buffer | null> {
  assertSafeStorageKey(key);

  const config = activeYandexStorageConfig();

  if (config) {
    try {
      const file = await yandexFiles(config).download(key);

      return Buffer.from(await file.arrayBuffer());
    } catch (error) {
      if (!isNotFound(error)) throw error;

      // Files written before the S3 switch still live on local disk.
      return readLocalUploadBytes(key);
    }
  }

  return readLocalUploadBytes(key);
}

async function deleteLocalUploadBytes(key: string): Promise<void> {
  try {
    await unlink(uploadAbsolutePath(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;

    throw error;
  }
}

/** Deleting a missing file is not an error: the row is the source of truth. */
export async function deleteUploadBytes(key: string): Promise<void> {
  assertSafeStorageKey(key);

  const config = activeYandexStorageConfig();

  if (config) {
    try {
      await yandexFiles(config).delete(key);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }

    await deleteLocalUploadBytes(key);

    return;
  }

  await deleteLocalUploadBytes(key);
}

/** Photo shims keep the existing callers and tests on the same primitives. */
export function photoAbsolutePath(key: string): string {
  return uploadAbsolutePath(key);
}

export const savePhotoBytes = saveUploadBytes;
export const readPhotoBytes = readUploadBytes;
export const deletePhotoBytes = deleteUploadBytes;
