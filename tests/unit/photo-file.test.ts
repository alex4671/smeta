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
  readYandexStorageConfig,
  saveUploadBytes,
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
  it("generates a per-user UUID key and rejects any path-like key", () => {
    const key = createPhotoStorageKey("user-a", "image/jpeg");

    expect(key).toMatch(/^users\/user-a\/photos\/[0-9a-f-]{36}\.jpg$/);
    expect(isSafeStorageKey(key)).toBe(true);
    expect(isSafeStorageKey("legacy-uuid.jpg")).toBe(true);
    expect(isSafeStorageKey("../escape.png")).toBe(false);
    expect(isSafeStorageKey("nested\\photo.png")).toBe(false);
    expect(isSafeStorageKey("nested/photo.png")).toBe(false);
    expect(isSafeStorageKey("users/user-a/photos/../escape.png")).toBe(false);
    expect(isSafeStorageKey("C:\\tmp\\photo.png")).toBe(false);
    expect(() => createPhotoStorageKey("../user-a", "image/jpeg")).toThrow(
      /Unsafe/,
    );
  });

  it("requires Object Storage and has no local-disk fallback", async () => {
    const names = [
      "YANDEX_BUCKET",
      "YANDEX_ACCESS_KEY_ID",
      "YANDEX_SECRET_ACCESS_KEY",
    ] as const;
    const previous = Object.fromEntries(
      names.map((name) => [name, process.env[name]]),
    );

    for (const name of names) delete process.env[name];

    try {
      expect(readYandexStorageConfig()).toBeNull();
      await expect(
        saveUploadBytes(
          "users/user-a/photos/key.png",
          new Uint8Array([1, 2, 3]),
        ),
      ).rejects.toThrow(/not configured/i);

      process.env.YANDEX_BUCKET = "bucket";
      process.env.YANDEX_ACCESS_KEY_ID = "key";

      expect(() => readYandexStorageConfig()).toThrow(/set together/);
    } finally {
      for (const name of names) {
        const value = previous[name];

        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
