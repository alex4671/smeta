/**
 * Photo-report file rules. A photo is accepted only when the bytes start with
 * a JPEG, PNG or WEBP signature and the browser's declared MIME agrees with
 * that signature. The checks are pure, so the route, the storage layer and the
 * tests share one definition.
 */

/** One photo: 8 MB of decoded bytes. */
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;

/** All photos of one owner, summed from the metadata rows. */
export const PHOTO_OWNER_QUOTA_BYTES = 100 * 1024 * 1024;

/**
 * The whole multipart body is checked against this cap from Content-Length
 * before it is buffered. It leaves room for the form fields around one photo.
 */
export const PHOTO_REQUEST_MAX_BYTES = PHOTO_MAX_BYTES + 1024 * 1024;

export type PhotoMimeType = "image/jpeg" | "image/png" | "image/webp";

const MIME_TO_EXTENSION: Record<PhotoMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46];
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50];

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;

  return signature.every((byte, index) => bytes[index] === byte);
}

/** The image type the bytes actually are; null for anything else. */
export function detectPhotoMime(bytes: Uint8Array): PhotoMimeType | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return "image/png";
  if (startsWith(bytes, JPEG_SIGNATURE)) return "image/jpeg";

  if (
    bytes.length >= 12 &&
    startsWith(bytes, RIFF_SIGNATURE) &&
    WEBP_SIGNATURE.every((byte, index) => bytes[8 + index] === byte)
  ) {
    return "image/webp";
  }

  return null;
}

export function photoExtension(mimeType: PhotoMimeType): string {
  return MIME_TO_EXTENSION[mimeType];
}

function isPhotoMimeType(value: string): value is PhotoMimeType {
  return value in MIME_TO_EXTENSION;
}

export type PhotoFileValidation =
  | { ok: true; mimeType: PhotoMimeType; extension: string }
  | { ok: false; error: string };

/** Validate the declared type and the bytes together, then map to a suffix. */
export function validatePhotoFile(
  declaredType: string,
  bytes: Uint8Array,
): PhotoFileValidation {
  if (bytes.length === 0) {
    return { ok: false, error: "Выберите файл фотографии." };
  }

  if (bytes.length > PHOTO_MAX_BYTES) {
    return { ok: false, error: "Фото не больше 8 МБ." };
  }

  const detected = detectPhotoMime(bytes);

  if (!detected) {
    return { ok: false, error: "Фото должно быть JPEG, PNG или WEBP." };
  }

  const declared = declaredType.split(";")[0]?.trim().toLowerCase() ?? "";

  if (!isPhotoMimeType(declared) || declared !== detected) {
    return {
      ok: false,
      error:
        "Тип файла не совпадает с его содержимым. Загрузите JPEG, PNG или WEBP.",
    };
  }

  return {
    ok: true,
    mimeType: detected,
    extension: photoExtension(detected),
  };
}

/**
 * An operator may lower the owner quota; an invalid value falls back to the
 * documented default rather than disabling the check.
 */
export function photoOwnerQuotaBytes(): number {
  const raw = process.env.PHOTO_OWNER_QUOTA_BYTES?.trim();

  if (!raw) return PHOTO_OWNER_QUOTA_BYTES;

  const value = Number(raw);

  return Number.isSafeInteger(value) && value > 0
    ? value
    : PHOTO_OWNER_QUOTA_BYTES;
}

/** True when the new file still fits after everything the owner already has. */
export function fitsPhotoQuota(
  usedBytes: number,
  newBytes: number,
  quotaBytes = PHOTO_OWNER_QUOTA_BYTES,
): boolean {
  if (!Number.isFinite(usedBytes) || usedBytes < 0) return false;
  if (!Number.isFinite(newBytes) || newBytes <= 0) return false;

  return usedBytes + newBytes <= quotaBytes;
}

/** Refuse a declared body above the cap before `request.formData()` buffers it. */
export function exceedsPhotoRequestLimit(
  request: Request,
  limit = PHOTO_REQUEST_MAX_BYTES,
): boolean {
  const header = request.headers.get("content-length");

  if (header === null) return false;

  const length = Number(header);

  return Number.isFinite(length) && length > limit;
}
