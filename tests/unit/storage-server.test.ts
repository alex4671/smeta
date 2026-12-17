import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  uploads: [] as Array<{
    key: string;
    options: { contentType?: string } | undefined;
  }>,
  downloads: [] as string[],
  deletes: [] as string[],
  adapter: null as unknown,
}));

vi.mock("files-sdk", () => {
  class MockFilesError extends Error {
    code: string;

    constructor(code: string, message = code) {
      super(message);
      this.name = "FilesError";
      this.code = code;
    }
  }

  class MockFiles {
    constructor(options: unknown) {
      void options;
    }

    async upload(
      key: string,
      bytes: Uint8Array,
      options?: { contentType?: string },
    ) {
      state.uploads.push({ key, options });
      state.files.set(key, Uint8Array.from(bytes));
    }

    async download(key: string) {
      state.downloads.push(key);

      const bytes = state.files.get(key);

      if (!bytes) throw new MockFilesError("NotFound");

      return new File([new Uint8Array(bytes)], key);
    }

    async delete(key: string) {
      state.deletes.push(key);

      if (!state.files.has(key)) throw new MockFilesError("NotFound");

      state.files.delete(key);
    }
  }

  return { Files: MockFiles, FilesError: MockFilesError };
});

vi.mock("files-sdk/yandex", () => ({
  yandex: (options: unknown) => {
    state.adapter = options;

    return options;
  },
}));

import {
  deleteUploadBytes,
  readUploadBytes,
  saveUploadBytes,
} from "../../app/lib/photos/storage.server";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const ENV_NAMES = [
  "YANDEX_BUCKET",
  "YANDEX_ACCESS_KEY_ID",
  "YANDEX_SECRET_ACCESS_KEY",
  "UPLOAD_DIR",
] as const;
const previous = Object.fromEntries(
  ENV_NAMES.map((name) => [name, process.env[name]]),
);

afterAll(() => {
  for (const name of ENV_NAMES) {
    const value = previous[name];

    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

beforeEach(() => {
  state.files.clear();
  state.uploads.length = 0;
  state.downloads.length = 0;
  state.deletes.length = 0;
  process.env.YANDEX_BUCKET = "test-bucket";
  process.env.YANDEX_ACCESS_KEY_ID = "test-key";
  process.env.YANDEX_SECRET_ACCESS_KEY = "test-secret";
  delete process.env.UPLOAD_DIR;
});

describe("object storage", () => {
  it("writes, reads and deletes bytes in the bucket with a content type", async () => {
    const key = "users/user-a/photos/1f2e.png";

    await saveUploadBytes(key, PNG);

    expect(state.uploads).toEqual([
      { key, options: { contentType: "image/png" } },
    ]);
    expect([...(await readUploadBytes(key))!]).toEqual([...PNG]);
    expect(await readUploadBytes("users/user-a/photos/missing.png")).toBeNull();

    await deleteUploadBytes(key);
    await deleteUploadBytes(key);

    expect(state.deletes).toEqual([key, key]);
    expect(state.files.size).toBe(0);
  });

  it("refuses unsafe keys before calling the bucket", async () => {
    await expect(
      saveUploadBytes("../escape.png", Uint8Array.from([1])),
    ).rejects.toThrow(/Unsafe/);
    await expect(readUploadBytes("../escape.png")).rejects.toThrow(/Unsafe/);
    await expect(deleteUploadBytes("../escape.png")).rejects.toThrow(/Unsafe/);
    expect(state.uploads).toEqual([]);
  });

  it("fails loudly when Object Storage is not configured, even with UPLOAD_DIR set", async () => {
    delete process.env.YANDEX_BUCKET;
    delete process.env.YANDEX_ACCESS_KEY_ID;
    delete process.env.YANDEX_SECRET_ACCESS_KEY;
    process.env.UPLOAD_DIR = "data/uploads";

    await expect(
      saveUploadBytes("users/user-a/photos/key.png", PNG),
    ).rejects.toThrow(/not configured/i);
    await expect(
      readUploadBytes("users/user-a/photos/key.png"),
    ).rejects.toThrow(/not configured/i);
    await expect(
      deleteUploadBytes("users/user-a/photos/key.png"),
    ).rejects.toThrow(/not configured/i);
    expect(state.uploads).toEqual([]);
  });
});
