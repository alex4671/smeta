import { describe, expect, it } from "vitest";

import {
  AVATAR_MAX_BYTES,
  exceedsProfileRequestLimit,
  LOGO_MAX_BYTES,
  PROFILE_REQUEST_MAX_BYTES,
  validateAvatar,
  validateLogo,
  validateSignature,
  validateStamp,
} from "../../app/lib/profile/logo";

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

function bytesWithSignature(signature: Uint8Array, length: number) {
  const bytes = new Uint8Array(length);

  bytes.set(signature.subarray(0, Math.min(signature.length, length)));

  return bytes;
}

describe("logo validation", () => {
  it("accepts a PNG and returns a data URL", () => {
    const result = validateLogo(PNG);

    expect(result).toMatchObject({ ok: true, mimeType: "image/png" });
    expect(
      result.ok && result.dataUrl.startsWith("data:image/png;base64,"),
    ).toBe(true);
  });

  it("accepts a JPEG and returns a data URL", () => {
    const result = validateLogo(JPEG);

    expect(result).toMatchObject({ ok: true, mimeType: "image/jpeg" });
    expect(
      result.ok && result.dataUrl.startsWith("data:image/jpeg;base64,"),
    ).toBe(true);
  });

  it("accepts a file exactly at the size limit", () => {
    expect(validateLogo(bytesWithSignature(PNG, LOGO_MAX_BYTES)).ok).toBe(true);
  });

  it("rejects a file one byte over the limit", () => {
    const result = validateLogo(bytesWithSignature(PNG, LOGO_MAX_BYTES + 1));

    expect(result).toEqual({
      ok: false,
      error: "Логотип не больше 200 КБ.",
    });
  });

  it("rejects a file whose signature is not PNG or JPEG", () => {
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);

    expect(validateLogo(gif)).toEqual({
      ok: false,
      error: "Логотип должен быть PNG или JPEG.",
    });
  });

  it("rejects an empty file", () => {
    expect(validateLogo(new Uint8Array())).toEqual({
      ok: false,
      error: "Выберите файл логотипа.",
    });
  });

  it("applies the same byte rules to the signature and the seal", () => {
    expect(validateSignature(PNG)).toMatchObject({ ok: true });
    expect(validateStamp(JPEG)).toMatchObject({ ok: true });
    expect(validateSignature(new Uint8Array())).toEqual({
      ok: false,
      error: "Выберите файл подписи.",
    });
    expect(validateStamp(bytesWithSignature(PNG, LOGO_MAX_BYTES + 1))).toEqual({
      ok: false,
      error: "Печать не больше 200 КБ.",
    });
    expect(validateSignature(Uint8Array.from([0x47, 0x49, 0x46]))).toEqual({
      ok: false,
      error: "Подпись должна быть PNG или JPEG.",
    });
  });
});

describe("avatar validation", () => {
  it("accepts PNG and JPEG at the avatar size limit", () => {
    expect(validateAvatar(PNG)).toMatchObject({
      ok: true,
      mimeType: "image/png",
    });
    expect(validateAvatar(JPEG)).toMatchObject({
      ok: true,
      mimeType: "image/jpeg",
    });
    expect(validateAvatar(bytesWithSignature(PNG, AVATAR_MAX_BYTES)).ok).toBe(
      true,
    );
  });

  it("rejects an oversized, wrong-type or empty avatar", () => {
    expect(
      validateAvatar(bytesWithSignature(PNG, AVATAR_MAX_BYTES + 1)),
    ).toEqual({ ok: false, error: "Аватар не больше 1 МБ." });
    expect(validateAvatar(Uint8Array.from([0x47, 0x49, 0x46]))).toEqual({
      ok: false,
      error: "Аватар должен быть PNG или JPEG.",
    });
    expect(validateAvatar(new Uint8Array())).toEqual({
      ok: false,
      error: "Выберите файл аватара.",
    });
  });
});

function requestWithLength(contentLength?: string): Request {
  const headers =
    contentLength === undefined
      ? undefined
      : { "content-length": contentLength };

  return new Request("http://localhost/profile", { method: "POST", headers });
}

describe("profile multipart cap", () => {
  it("rejects a body above the cap before it is parsed", () => {
    expect(
      exceedsProfileRequestLimit(
        requestWithLength(String(PROFILE_REQUEST_MAX_BYTES + 1)),
      ),
    ).toBe(true);
  });

  it("allows the cap, a missing header and a malformed header", () => {
    expect(
      exceedsProfileRequestLimit(
        requestWithLength(String(PROFILE_REQUEST_MAX_BYTES)),
      ),
    ).toBe(false);
    expect(exceedsProfileRequestLimit(requestWithLength())).toBe(false);
    expect(exceedsProfileRequestLimit(requestWithLength("not-a-number"))).toBe(
      false,
    );
  });
});
