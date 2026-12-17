/**
 * Contractor image validation. A logo, signature or seal is accepted only when
 * the bytes start with a PNG or JPEG signature and the decoded file is at most
 * 200 KB. The image is then stored as a data URL in the profile row, never on
 * disk. All three reuse the same byte checks; only the message differs.
 */

export const LOGO_MAX_BYTES = 200 * 1024;

/**
 * The whole multipart body is buffered before the logo bytes are checked, so
 * the profile route refuses a declared body above this cap before parsing it.
 * The cap leaves room for the form chrome around a 200 KB image.
 */
export const PROFILE_REQUEST_MAX_BYTES = 1024 * 1024;

export const AVATAR_MAX_BYTES = 1024 * 1024;
export const AVATAR_REQUEST_MAX_BYTES = AVATAR_MAX_BYTES + 64 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

export type LogoMimeType = "image/png" | "image/jpeg";

export type ImageValidation =
  | { ok: true; mimeType: LogoMimeType; dataUrl: string }
  | { ok: false; error: string };

export type LogoValidation = ImageValidation;

type ImageMessages = {
  empty: string;
  tooLarge: string;
  wrongType: string;
};

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;

  return signature.every((byte, index) => bytes[index] === byte);
}

/**
 * Base64 for a browser and a Node process alike. btoa is a global in both;
 * chunking keeps the argument count of fromCharCode bounded.
 */
function toBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 0x8000;

  for (let index = 0; index < bytes.length; index += chunkSize) {
    chunks.push(
      String.fromCharCode(...bytes.subarray(index, index + chunkSize)),
    );
  }

  return btoa(chunks.join(""));
}

function toDataUrl(bytes: Uint8Array, mimeType: LogoMimeType): string {
  return `data:${mimeType};base64,${toBase64(bytes)}`;
}

/**
 * True when the request declares a body larger than the profile cap. A missing
 * or malformed Content-Length is not a pass by itself: the byte-level logo
 * check still decides what is stored.
 */
export function exceedsProfileRequestLimit(
  request: Request,
  limit = PROFILE_REQUEST_MAX_BYTES,
): boolean {
  const header = request.headers.get("content-length");

  if (header === null) return false;

  const length = Number(header);

  return Number.isFinite(length) && length > limit;
}

function validateImage(
  bytes: Uint8Array,
  messages: ImageMessages,
  maxBytes = LOGO_MAX_BYTES,
): ImageValidation {
  if (bytes.length === 0) {
    return { ok: false, error: messages.empty };
  }

  if (bytes.length > maxBytes) {
    return { ok: false, error: messages.tooLarge };
  }

  if (startsWith(bytes, PNG_SIGNATURE)) {
    return {
      ok: true,
      mimeType: "image/png",
      dataUrl: toDataUrl(bytes, "image/png"),
    };
  }

  if (startsWith(bytes, JPEG_SIGNATURE)) {
    return {
      ok: true,
      mimeType: "image/jpeg",
      dataUrl: toDataUrl(bytes, "image/jpeg"),
    };
  }

  return { ok: false, error: messages.wrongType };
}

/** Validate the uploaded bytes and turn them into the stored logo data URL. */
export function validateLogo(bytes: Uint8Array): LogoValidation {
  return validateImage(bytes, {
    empty: "Выберите файл логотипа.",
    tooLarge: "Логотип не больше 200 КБ.",
    wrongType: "Логотип должен быть PNG или JPEG.",
  });
}

/** Validate the signature image with the same rules as the logo. */
export function validateSignature(bytes: Uint8Array): ImageValidation {
  return validateImage(bytes, {
    empty: "Выберите файл подписи.",
    tooLarge: "Подпись не больше 200 КБ.",
    wrongType: "Подпись должна быть PNG или JPEG.",
  });
}

/** Validate the seal image with the same rules as the logo. */
export function validateStamp(bytes: Uint8Array): ImageValidation {
  return validateImage(bytes, {
    empty: "Выберите файл печати.",
    tooLarge: "Печать не больше 200 КБ.",
    wrongType: "Печать должна быть PNG или JPEG.",
  });
}

/** Validate the account avatar with the same byte rules, at a 1 MB cap. */
export function validateAvatar(bytes: Uint8Array): ImageValidation {
  return validateImage(
    bytes,
    {
      empty: "Выберите файл аватара.",
      tooLarge: "Аватар не больше 1 МБ.",
      wrongType: "Аватар должен быть PNG или JPEG.",
    },
    AVATAR_MAX_BYTES,
  );
}
