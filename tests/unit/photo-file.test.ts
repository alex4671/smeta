import { describe, expect, it } from "vitest";

import {
  PHOTO_MAX_BYTES,
  PHOTO_OWNER_QUOTA_BYTES,
  detectPhotoMime,
  exceedsPhotoRequestLimit,
  fitsPhotoQuota,
  photoExtension,
  validatePhotoFile,
} from "../../app/lib/photos/photo-file";
import {
  PHOTO_KINDS,
  photoKindLabel,
  readPhotoKind,
} from "../../app/lib/photos/photo-kind";
import {
  createPhotoStorageKey,
  isSafeStorageKey,
  photoAbsolutePath,
  uploadDirectory,
} from "../../app/lib/photos/storage.server";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
  "base64",
);
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32),
]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.from([0x1a, 0, 0, 0]),
  Buffer.from("WEBPVP8 "),
  Buffer.alloc(16),
]);

describe("photo MIME detection", () => {
  it("recognises PNG, JPEG and WEBP from their bytes", () => {
    expect(detectPhotoMime(PNG)).toBe("image/png");
    expect(detectPhotoMime(JPEG)).toBe("image/jpeg");
    expect(detectPhotoMime(WEBP)).toBe("image/webp");
  });

  it("rejects bytes that are not an allowed image", () => {
    expect(detectPhotoMime(Buffer.from("not an image"))).toBeNull();
    expect(detectPhotoMime(new Uint8Array())).toBeNull();
  });
});

describe("photo file validation", () => {
  it("accepts a declared type that matches the signature", () => {
    expect(validatePhotoFile("image/png", PNG)).toEqual({
      ok: true,
      mimeType: "image/png",
      extension: "png",
    });
  });

  it("rejects a declared type that disagrees with the bytes", () => {
    expect(validatePhotoFile("image/png", JPEG)).toMatchObject({
      ok: false,
    });
    expect(validatePhotoFile("image/webp", PNG)).toMatchObject({ ok: false });
  });

  it("rejects unsupported declared types", () => {
    expect(validatePhotoFile("image/gif", PNG)).toMatchObject({ ok: false });
    expect(validatePhotoFile("application/pdf", PNG)).toMatchObject({
      ok: false,
    });
  });

  it("rejects an empty or oversized file", () => {
    expect(validatePhotoFile("image/png", new Uint8Array())).toMatchObject({
      ok: false,
    });

    const oversized = new Uint8Array(PHOTO_MAX_BYTES + 1);
    oversized.set(PNG.subarray(0, 8));

    expect(validatePhotoFile("image/png", oversized)).toMatchObject({
      ok: false,
    });
  });

  it("maps the detected MIME to a storage extension", () => {
    expect(photoExtension("image/jpeg")).toBe("jpg");
    expect(photoExtension("image/png")).toBe("png");
    expect(photoExtension("image/webp")).toBe("webp");
  });
});

describe("photo request and quota limits", () => {
  it("rejects a declared request body above the cap before reading it", () => {
    const request = new Request("http://localhost/estimates/x", {
      method: "POST",
      headers: { "content-length": String(PHOTO_MAX_BYTES * 3) },
    });

    expect(exceedsPhotoRequestLimit(request)).toBe(true);
    expect(
      exceedsPhotoRequestLimit(
        new Request("http://localhost/estimates/x", { method: "POST" }),
      ),
    ).toBe(false);
  });

  it("counts the owner's whole library against one quota", () => {
    expect(fitsPhotoQuota(0, 100)).toBe(true);
    expect(fitsPhotoQuota(PHOTO_OWNER_QUOTA_BYTES - 100, 100)).toBe(true);
    expect(fitsPhotoQuota(PHOTO_OWNER_QUOTA_BYTES - 99, 100)).toBe(false);
  });
});

describe("photo kinds", () => {
  it("accepts only the four documented kinds", () => {
    for (const kind of PHOTO_KINDS) expect(readPhotoKind(kind)).toBe(kind);
    expect(readPhotoKind("selfie")).toBeNull();
    expect(readPhotoKind(null)).toBeNull();
  });

  it("labels a kind in Russian", () => {
    expect(photoKindLabel("before")).toBe("До");
    expect(photoKindLabel("after")).toBe("После");
    expect(photoKindLabel("hidden_work")).toBe("Скрытые работы");
    expect(photoKindLabel("other")).toBe("Другое");
  });
});

describe("photo storage keys", () => {
  it("generates a flat UUID key and rejects any path-like key", () => {
    const key = createPhotoStorageKey("image/jpeg");

    expect(key).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    expect(isSafeStorageKey(key)).toBe(true);
    expect(isSafeStorageKey("../escape.png")).toBe(false);
    expect(isSafeStorageKey("nested\\photo.png")).toBe(false);
    expect(isSafeStorageKey("nested/photo.png")).toBe(false);
    expect(isSafeStorageKey("C:\\tmp\\photo.png")).toBe(false);
    expect(() => photoAbsolutePath("../escape.png")).toThrow(/Unsafe/);
  });

  it("refuses an upload directory inside public/", () => {
    const previous = process.env.UPLOAD_DIR;

    process.env.UPLOAD_DIR = "public/uploads";

    try {
      expect(() => uploadDirectory()).toThrow(/public/);
    } finally {
      if (previous === undefined) delete process.env.UPLOAD_DIR;
      else process.env.UPLOAD_DIR = previous;
    }
  });
});
